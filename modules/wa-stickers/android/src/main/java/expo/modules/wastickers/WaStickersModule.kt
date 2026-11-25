package expo.modules.wastickers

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
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.segmentation.subject.SubjectSegmentation
import com.google.mlkit.vision.segmentation.subject.SubjectSegmenterOptions
import android.content.Context
import expo.modules.kotlin.Promise
import java.io.File
import java.io.FileOutputStream
import android.content.pm.PackageManager
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class WaStickersModule : Module() {
  private val context
    get() = appContext.reactContext ?: throw CodedException("No Android context")

  // Latest ACTION_SEND intent delivered while the app was already running (see OnNewIntent below).
  private var pendingIntent: Intent? = null

  private fun isInstalled(pkg: String): Boolean = try {
    context.packageManager.getPackageInfo(pkg, 0)
    true
  } catch (e: PackageManager.NameNotFoundException) {
    false
  }

  override fun definition() = ModuleDefinition {
    Name("WaStickers")

    AsyncFunction("isWhatsAppInstalled") {
      isInstalled("com.whatsapp") || isInstalled("com.whatsapp.w4b")
    }

    // Cuts the main subject out of a photo. Returns a file:// URI of a transparent PNG.
    AsyncFunction("removeBackground") { uri: String, promise: Promise ->
      val ctx = context
      val segmenter = SubjectSegmentation.getClient(SubjectSegmenterOptions.Builder().enableForegroundBitmap().build())
      try {
        val image = InputImage.fromFilePath(ctx, Uri.parse(uri))
        segmenter.process(image)
          .addOnSuccessListener { result ->
            val bmp: Bitmap? = result.foregroundBitmap
            if (bmp == null) {
              promise.reject("E_NO_SUBJECT", "No clear subject was found in this photo.", null)
            } else {
              try {
                val out = File(ctx.cacheDir, "cutout_" + System.currentTimeMillis() + ".png")
                FileOutputStream(out).use { bmp.compress(Bitmap.CompressFormat.PNG, 100, it) }
                promise.resolve(Uri.fromFile(out).toString())
              } catch (e: Exception) {
                promise.reject("E_WRITE", e.message, e)
              }
            }
          }
          .addOnFailureListener { e -> promise.reject("E_SEGMENTATION", e.message ?: "Background removal failed", e) }
          .addOnCompleteListener { segmenter.close() }
      } catch (e: Exception) {
        segmenter.close()
        promise.reject("E_SEGMENTATION", e.message ?: "Could not read the image", e)
      }
    }

    // Finds each separate subject in a busy photo. Returns up to 6 cut-outs (largest first), each a cropped
    // transparent PNG: [{ uri, width, height, x, y }]. The caller lets the user tap the one they want.
    AsyncFunction("findSubjects") { uri: String, promise: Promise ->
      val ctx = context
      val options = SubjectSegmenterOptions.Builder()
        .enableMultipleSubjects(SubjectSegmenterOptions.SubjectResultOptions.Builder().enableSubjectBitmap().build())
        .build()
      val segmenter = SubjectSegmentation.getClient(options)
      try {
        val image = InputImage.fromFilePath(ctx, Uri.parse(uri))
        segmenter.process(image)
          .addOnSuccessListener { result ->
            try {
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
            } catch (e: Exception) {
              promise.reject("E_WRITE", e.message, e)
            }
          }
          .addOnFailureListener { e -> promise.reject("E_SEGMENTATION", e.message ?: "Subject detection failed", e) }
          .addOnCompleteListener { segmenter.close() }
      } catch (e: Exception) {
        segmenter.close()
        promise.reject("E_SEGMENTATION", e.message ?: "Could not read the image", e)
      }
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
  }
}
