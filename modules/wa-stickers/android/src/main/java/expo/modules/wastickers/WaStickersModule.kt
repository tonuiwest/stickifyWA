package expo.modules.wastickers

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ContentValues
import android.content.Intent
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.RectF
import android.media.MediaMetadataRetriever
import android.net.Uri
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.segmentation.subject.SubjectSegmentation
import com.google.mlkit.vision.segmentation.subject.SubjectSegmenterOptions
import android.content.Context
import expo.modules.kotlin.Promise
import com.google.android.play.core.appupdate.AppUpdateManagerFactory
import com.google.android.play.core.appupdate.AppUpdateOptions
import com.google.android.play.core.install.model.AppUpdateType
import com.google.android.play.core.install.model.UpdateAvailability
import com.google.android.play.core.review.ReviewManagerFactory
import java.io.File
import java.io.FileOutputStream
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import android.content.pm.PackageManager
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class WaStickersModule : Module() {
  private val context
    get() = appContext.reactContext ?: throw CodedException("No Android context")

  // Latest ACTION_SEND intent delivered while the app was already running (see OnNewIntent below).
  private var pendingIntent: Intent? = null

  private var videoPick: Promise? = null

  private val cutoutQueue = Executors.newSingleThreadExecutor()
  private val cancelledJobs: MutableSet<String> = ConcurrentHashMap.newKeySet()

  private fun isInstalled(pkg: String): Boolean = try {
    context.packageManager.getPackageInfo(pkg, 0)
    true
  } catch (e: PackageManager.NameNotFoundException) {
    false
  }

  // Every worker thread goes through here: an uncaught Throwable on a raw Thread kills the whole app, so anything
  // that escapes (including Errors such as NoClassDefFoundError or OutOfMemoryError) is reported to JS instead.
  private fun runInBackground(promise: Promise, block: () -> Unit) {
    Thread {
      try {
        block()
      } catch (t: Throwable) {
        try { promise.reject("E_NATIVE", t.message ?: t.javaClass.simpleName, t) } catch (ignored: Throwable) { }
      }
    }.start()
  }

  override fun definition() = ModuleDefinition {
    Name("WaStickers")

    AsyncFunction("isWhatsAppInstalled") {
      isInstalled("com.whatsapp") || isInstalled("com.whatsapp.w4b")
    }

    Events("onCutoutProgress", "onPreviewFrame")

    // Downloads the segmentation model ahead of time (a no-op once installed). Resolves false if it is not ready yet.
    AsyncFunction("prepareBackgroundRemoval") { promise: Promise ->
      val ctx = context
      runInBackground(promise) {
        val segmenter = SubjectSegmentation.getClient(SubjectSegmenterOptions.Builder().enableForegroundConfidenceMask().build())
        try {
          SegmentationModel.ensureReady(ctx, segmenter)
          promise.resolve(true)
        } catch (e: Exception) {
          promise.resolve(false)
        } finally {
          segmenter.close()
        }
      }
    }

    // Cuts the main subject out of a photo. Returns a file:// URI of a transparent PNG.
    AsyncFunction("removeBackground") { uri: String, promise: Promise ->
      val ctx = context
      runInBackground(promise) {
        val segmenter = SubjectSegmentation.getClient(SubjectSegmenterOptions.Builder().enableForegroundBitmap().build())
        try {
          SegmentationModel.ensureReady(ctx, segmenter)
          val image = InputImage.fromFilePath(ctx, Uri.parse(uri))
          val result = SegmentationModel.withRetry { Tasks.await(segmenter.process(image), 30, TimeUnit.SECONDS) }
          val bmp: Bitmap? = result.foregroundBitmap
          if (bmp == null) {
            promise.reject("E_NO_SUBJECT", "No clear subject was found in this photo.", null)
          } else {
            val out = File(ctx.cacheDir, "cutout_" + System.currentTimeMillis() + ".png")
            FileOutputStream(out).use { bmp.compress(Bitmap.CompressFormat.PNG, 100, it) }
            promise.resolve(Uri.fromFile(out).toString())
          }
        } catch (e: CodedException) {
          promise.reject(e)
        } catch (e: Exception) {
          promise.reject("E_SEGMENTATION", e.message ?: "Background removal failed", e)
        } finally {
          segmenter.close()
        }
      }
    }

    // Finds each separate subject in a busy photo. Returns up to 6 cut-outs (largest first), each a cropped
    // transparent PNG: [{ uri, width, height, x, y }]. The caller lets the user tap the one they want.
    AsyncFunction("findSubjects") { uri: String, promise: Promise ->
      val ctx = context
      runInBackground(promise) {
        val options = SubjectSegmenterOptions.Builder()
          .enableMultipleSubjects(SubjectSegmenterOptions.SubjectResultOptions.Builder().enableSubjectBitmap().build())
          .build()
        val segmenter = SubjectSegmentation.getClient(options)
        try {
          SegmentationModel.ensureReady(ctx, segmenter)
          val image = InputImage.fromFilePath(ctx, Uri.parse(uri))
          val result = SegmentationModel.withRetry { Tasks.await(segmenter.process(image), 30, TimeUnit.SECONDS) }
          val stamp = System.currentTimeMillis()
          val found = result.subjects
            .filter { it.bitmap != null }
            .sortedByDescending { it.width * it.height }
            .take(6)
            .mapIndexed { i, sub ->
              val f = File(ctx.cacheDir, "subject_" + stamp + "_" + i + ".png")
              FileOutputStream(f).use { sub.bitmap!!.compress(Bitmap.CompressFormat.PNG, 100, it) }
              mapOf("uri" to Uri.fromFile(f).toString(), "width" to sub.width, "height" to sub.height, "x" to sub.startX, "y" to sub.startY)
            }
          promise.resolve(found)
        } catch (e: CodedException) {
          promise.reject(e)
        } catch (e: Exception) {
          promise.reject("E_SEGMENTATION", e.message ?: "Subject detection failed", e)
        } finally {
          segmenter.close()
        }
      }
    }

    // Video clip -> background-free 512x512 PNG frames (file:// URIs, in order). One job runs at a time; progress is
    // reported through onCutoutProgress and a job can be dropped with cancelCutout (see BackgroundCutout.kt).
    AsyncFunction("cutoutVideoFrames") { uri: String, startMs: Double, durationMs: Double, fps: Int, job: String, promise: Promise ->
      val ctx = context
      cutoutQueue.execute {
        try {
          val frames = VideoCutout.run(ctx, uri, startMs, durationMs, fps, { cancelledJobs.contains(job) }) { stage, done, total ->
            sendEvent("onCutoutProgress", mapOf("job" to job, "stage" to stage, "done" to done, "total" to total))
          }
          promise.resolve(frames)
        } catch (e: CodedException) {
          promise.reject(e)
        } catch (e: Exception) {
          promise.reject("E_SEGMENTATION", e.message ?: "Background removal failed", e)
        } catch (e: OutOfMemoryError) {
          promise.reject("E_MEMORY", "Not enough memory for this clip. Choose a shorter part and try again.", null)
        } finally {
          cancelledJobs.remove(job)
        }
      }
    }

    Function("cancelCutout") { job: String ->
      cancelledJobs.add(job)
      Unit
    }

    // Saves a PNG into Pictures/Stickify. Uses MediaStore, which needs NO storage permission on Android 10+.
    AsyncFunction("saveImageToGallery") { uri: String, displayName: String, promise: Promise ->
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
        promise.reject("E_UNSUPPORTED", "Saving to the gallery needs Android 10 or newer. Use Send to a chat instead.", null)
        return@AsyncFunction
      }
      try {
        val resolver = context.contentResolver
        val values = ContentValues().apply {
          put(MediaStore.Images.Media.DISPLAY_NAME, displayName)
          put(MediaStore.Images.Media.MIME_TYPE, "image/png")
          put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/Stickify")
          put(MediaStore.Images.Media.IS_PENDING, 1)
        }
        val dest = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values)
          ?: throw IllegalStateException("Could not create the image")
        resolver.openOutputStream(dest)?.use { out ->
          resolver.openInputStream(Uri.parse(uri))?.use { input -> input.copyTo(out) }
        } ?: throw IllegalStateException("Could not write the image")
        values.clear()
        values.put(MediaStore.Images.Media.IS_PENDING, 0)
        resolver.update(dest, values, null, null)
        promise.resolve(dest.toString())
      } catch (e: Exception) {
        promise.reject("E_SAVE", e.message ?: "Could not save the image", e)
      }
    }

    // Opens the system video picker and resolves with the video's content:// URI (null if cancelled). The video is read
    // where it is: copying it into the app first takes ages for long clips and can fill the phone's storage.
    AsyncFunction("pickVideo") { promise: Promise ->
      val activity = appContext.currentActivity
      if (activity == null) {
        promise.reject("E_PICKER", "The gallery cannot be opened right now.", null)
        return@AsyncFunction
      }
      // Full-size copies left behind by earlier picks.
      File(context.cacheDir, "ImagePicker").listFiles { f -> f.extension == "mp4" }?.forEach { it.delete() }
      videoPick?.resolve(null)
      videoPick = promise
      val anyPicker = Intent(Intent.ACTION_GET_CONTENT).setType("video/*").addCategory(Intent.CATEGORY_OPENABLE)
      val first = if (Build.VERSION.SDK_INT >= 33) Intent(MediaStore.ACTION_PICK_IMAGES).setType("video/*") else anyPicker
      try {
        try {
          activity.startActivityForResult(first, PICK_VIDEO_REQUEST)
        } catch (e: ActivityNotFoundException) {
          activity.startActivityForResult(anyPicker, PICK_VIDEO_REQUEST)
        }
      } catch (e: Exception) {
        videoPick = null
        promise.reject("E_PICKER", "No app on this phone can pick a video.", e)
      }
    }.runOnQueue(Queues.MAIN)

    OnActivityResult { _, result ->
      if (result.requestCode == PICK_VIDEO_REQUEST) {
        val waiting = videoPick
        videoPick = null
        waiting?.resolve(if (result.resultCode == Activity.RESULT_OK) result.data?.data?.toString() else null)
      }
    }

    // Evenly spaced small thumbnails across a whole video, for the trim strip: { durationMs, thumbs: [file:// URIs] }.
    AsyncFunction("getVideoThumbnails") { uri: String, count: Int, heightPx: Int, promise: Promise ->
      val ctx = context
      val retriever = MediaMetadataRetriever()
      try {
        retriever.setDataSource(ctx, Uri.parse(uri))
        val durationMs = (retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION) ?: "0").toLongOrNull() ?: 0L
        val n = count.coerceIn(2, 16)
        val stamp = System.currentTimeMillis()
        val thumbs = ArrayList<String>()
        for (i in 0 until n) {
          val tUs = (((i + 0.5) / n) * durationMs * 1000.0).toLong()
          val src = retriever.getFrameAtTime(tUs, MediaMetadataRetriever.OPTION_CLOSEST_SYNC) ?: continue
          val scale = heightPx.toFloat() / src.height
          val small = Bitmap.createScaledBitmap(src, maxOf(1, (src.width * scale).toInt()), heightPx, true)
          if (small !== src) src.recycle()
          val f = File(ctx.cacheDir, "vthumb_" + stamp + "_" + i + ".jpg")
          FileOutputStream(f).use { small.compress(Bitmap.CompressFormat.JPEG, 70, it) }
          small.recycle()
          thumbs.add(Uri.fromFile(f).toString())
        }
        promise.resolve(mapOf("durationMs" to durationMs, "thumbs" to thumbs))
      } catch (e: Exception) {
        promise.reject("E_THUMBS", e.message ?: "Could not read this video", e)
      } finally {
        try { retriever.release() } catch (e: Exception) { }
      }
    }

    // Small preview frames for the trim screen. Each is announced through onPreviewFrame as soon as it is decoded; the
    // promise resolves with all of them in time order. cancelCutout(job) stops it (see VideoPreview.kt).
    AsyncFunction("getVideoPreviewFrames") { uri: String, startMs: Double, durationMs: Double, fps: Int, size: Int, job: String, promise: Promise ->
      val ctx = context
      runInBackground(promise) {
        try {
          val frames = VideoPreview.run(ctx, uri, startMs, durationMs, fps, size, { cancelledJobs.contains(job) }) { index, total, frame ->
            sendEvent("onPreviewFrame", mapOf("job" to job, "index" to index, "total" to total, "uri" to frame))
          }
          promise.resolve(frames)
        } catch (e: CodedException) {
          promise.reject(e)
        } catch (e: Exception) {
          promise.reject("E_FRAMES", e.message ?: "Could not read this video", e)
        } finally {
          cancelledJobs.remove(job)
        }
      }
    }

    // Grabs evenly spaced frames from a video, each fitted (contain) onto a transparent 512x512 PNG.
    // Returns the file:// URIs in order. Used to turn a short clip into an animated sticker.
    AsyncFunction("extractVideoFrames") { uri: String, startMs: Double, durationMs: Double, fps: Int, promise: Promise ->
      val ctx = context
      val retriever = MediaMetadataRetriever()
      try {
        retriever.setDataSource(ctx, Uri.parse(uri))
        val count = ((durationMs / 1000.0) * fps).toInt().coerceIn(2, 30)
        val stamp = System.currentTimeMillis()
        val size = 512
        val out = ArrayList<String>()
        val paint = Paint(Paint.FILTER_BITMAP_FLAG)
        for (i in 0 until count) {
          val tUs = ((startMs + i * 1000.0 / fps) * 1000.0).toLong()
          val src = retriever.getFrameAtTime(tUs, MediaMetadataRetriever.OPTION_CLOSEST) ?: continue
          val frame = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
          val scale = minOf(size.toFloat() / src.width, size.toFloat() / src.height)
          val w = src.width * scale
          val h = src.height * scale
          Canvas(frame).drawBitmap(src, null, RectF((size - w) / 2f, (size - h) / 2f, (size + w) / 2f, (size + h) / 2f), paint)
          src.recycle()
          val f = File(ctx.cacheDir, "vframe_" + stamp + "_" + i + ".png")
          FileOutputStream(f).use { frame.compress(Bitmap.CompressFormat.PNG, 100, it) }
          frame.recycle()
          out.add(Uri.fromFile(f).toString())
        }
        if (out.size < 2) promise.reject("E_FRAMES", "Could not read enough frames from this video.", null)
        else promise.resolve(out)
      } catch (e: Exception) {
        promise.reject("E_FRAMES", e.message ?: "Could not read this video", e)
      } finally {
        try { retriever.release() } catch (e: Exception) { }
      }
    }

    // An image sent to the app from the system share sheet (Gallery, Chrome, ...). Returns a file:// URI of a
    // private copy, or null. Consumed once so it is not re-opened on the next resume.
    AsyncFunction("getSharedImage") {
      val activity = appContext.currentActivity
      val intent = pendingIntent ?: activity?.intent
      if (intent == null || intent.action != Intent.ACTION_SEND || intent.type?.startsWith("image/") != true) {
        return@AsyncFunction null
      }
      @Suppress("DEPRECATION")
      val src = intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM) ?: return@AsyncFunction null
      val ext = when (intent.type) { "image/png" -> "png"; "image/webp" -> "webp"; else -> "jpg" }
      val out = File(context.cacheDir, "shared_" + System.currentTimeMillis() + "." + ext)
      context.contentResolver.openInputStream(src)?.use { input -> FileOutputStream(out).use { input.copyTo(it) } }
        ?: return@AsyncFunction null
      pendingIntent = null
      activity?.intent = Intent()
      Uri.fromFile(out).toString()
    }

    OnNewIntent { intent -> pendingIntent = intent }

    // Google Play in-app update. If Play has a newer version (or an update that was started is still pending),
    // show Play's full-screen update flow. Resolves "started", "none" or "unavailable"; never throws, so an
    // install from outside Play, no Play services, or no network simply means "no update".
    AsyncFunction("checkForAppUpdate") { promise: Promise ->
      try {
        val activity = appContext.currentActivity
        if (activity == null) { promise.resolve("unavailable"); return@AsyncFunction }
        val manager = AppUpdateManagerFactory.create(activity.applicationContext)
        manager.appUpdateInfo
          .addOnSuccessListener { info ->
            try {
              val availability = info.updateAvailability()
              val canStart = (availability == UpdateAvailability.UPDATE_AVAILABLE ||
                availability == UpdateAvailability.DEVELOPER_TRIGGERED_UPDATE_IN_PROGRESS) &&
                info.isUpdateTypeAllowed(AppUpdateType.IMMEDIATE)
              val current = appContext.currentActivity
              if (canStart && current != null && !current.isFinishing) {
                manager.startUpdateFlowForResult(info, current, AppUpdateOptions.defaultOptions(AppUpdateType.IMMEDIATE), UPDATE_REQUEST_CODE)
                promise.resolve("started")
              } else {
                promise.resolve("none")
              }
            } catch (t: Throwable) {
              promise.resolve("unavailable")
            }
          }
          .addOnFailureListener { promise.resolve("unavailable") }
      } catch (t: Throwable) {
        promise.resolve("unavailable")
      }
    }

    // Google Play in-app review: Google's own star sheet over the app, so the rating lands on the Play listing.
    // Resolves "done" once the flow has finished (Google never says whether a rating was left, or whether the sheet
    // was shown at all: over quota it returns at once) or "unavailable" (not a Play install, no Play services,
    // no activity). Never throws, so the caller can fall back to opening the store page.
    AsyncFunction("requestInAppReview") { promise: Promise ->
      try {
        val activity = appContext.currentActivity
        if (activity == null) { promise.resolve("unavailable"); return@AsyncFunction }
        val manager = ReviewManagerFactory.create(activity.applicationContext)
        manager.requestReviewFlow().addOnCompleteListener { request ->
          try {
            val current = appContext.currentActivity
            if (!request.isSuccessful || current == null || current.isFinishing) {
              promise.resolve("unavailable")
            } else {
              manager.launchReviewFlow(current, request.result).addOnCompleteListener { promise.resolve("done") }
            }
          } catch (t: Throwable) {
            promise.resolve("unavailable")
          }
        }
      } catch (t: Throwable) {
        promise.resolve("unavailable")
      }
    }

    // rootDir is unused on Android: the ContentProvider reads <filesDir>/sticker_packs itself.
    AsyncFunction("addStickerPack") { identifier: String, name: String, _rootDir: String ->
      val activity = appContext.currentActivity ?: throw CodedException("No foreground activity")
      val intent = Intent().apply {
        action = "com.whatsapp.intent.action.ENABLE_STICKER_PACK"
        putExtra("sticker_pack_id", identifier)
        putExtra("sticker_pack_authority", StickerContentProvider.authority(context))
        putExtra("sticker_pack_name", name)
      }
      if (intent.resolveActivity(activity.packageManager) == null) {
        throw CodedException("WhatsApp is not installed or is too old to add sticker packs. Update WhatsApp and try again.")
      }
      activity.startActivityForResult(intent, ADD_PACK_REQUEST)
      "launched"
    }
  }

  companion object {
    const val ADD_PACK_REQUEST = 200
    const val PICK_VIDEO_REQUEST = 201
    const val UPDATE_REQUEST_CODE = 202
  }
}
