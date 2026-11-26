package expo.modules.wastickers

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.RectF
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Build
import android.os.SystemClock
import com.google.android.gms.common.moduleinstall.ModuleInstall
import com.google.android.gms.common.moduleinstall.ModuleInstallRequest
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.common.MlKitException
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.segmentation.subject.SubjectSegmentation
import com.google.mlkit.vision.segmentation.subject.SubjectSegmenter
import com.google.mlkit.vision.segmentation.subject.SubjectSegmenterOptions
import expo.modules.kotlin.exception.CodedException
import java.io.File
import java.io.FileOutputStream
import java.util.concurrent.ExecutionException
import java.util.concurrent.TimeUnit

// Background removal that works the first time.
//
// The ML Kit segmentation model is not inside the app: Google Play services downloads it. Until that finishes every
// request fails, which is why people had to "try again". So: wait for the model before using it, and retry the
// "not ready yet" errors instead of giving up.
object SegmentationModel {
  private const val DOWNLOAD_TIMEOUT_MS = 90_000L
  private const val NOT_READY =
    "The background remover is still downloading (first time only). Check your internet connection and try again in a moment."

  fun ensureReady(ctx: Context, segmenter: SubjectSegmenter, onWaiting: () -> Unit = {}, isCancelled: () -> Boolean = { false }) {
    val client = ModuleInstall.getClient(ctx)
    fun available(): Boolean =
      Tasks.await(client.areModulesAvailable(segmenter), 15, TimeUnit.SECONDS).areModulesAvailable()
    try {
      if (available()) return
      onWaiting()
      Tasks.await(client.installModules(ModuleInstallRequest.newBuilder().addApi(segmenter).build()), 30, TimeUnit.SECONDS)
      val deadline = SystemClock.elapsedRealtime() + DOWNLOAD_TIMEOUT_MS
      while (!available()) {
        if (isCancelled()) throw CodedException("E_CANCELLED", "Cancelled", null)
        if (SystemClock.elapsedRealtime() > deadline) throw CodedException("E_MODEL", NOT_READY, null)
        Thread.sleep(700)
      }
    } catch (e: CodedException) {
      throw e
    } catch (e: Exception) {
      // The availability check itself failed (e.g. offline). Carry on: segmentation retries and reports its own error.
    }
  }

  // Runs one segmentation request, waiting out the short window where the model is installed but not yet loadable.
  fun <T> withRetry(isCancelled: () -> Boolean = { false }, request: () -> T): T {
    var attempt = 0
    while (true) {
      try {
        return request()
      } catch (e: ExecutionException) {
        val cause = e.cause
        val notReady = cause is MlKitException && cause.errorCode == MlKitException.UNAVAILABLE
        attempt++
        if (isCancelled() || attempt >= (if (notReady) 30 else 3)) {
          if (notReady) throw CodedException("E_MODEL", NOT_READY, cause)
          throw CodedException("E_SEGMENTATION", cause?.message ?: "Background removal failed", cause)
        }
        Thread.sleep(if (notReady) 1000L else 200L)
      }
    }
  }
}

// Cuts the subject out of every frame of a video clip. Compared with cutting out saved frames one at a time:
//  - frames are segmented at up to 768 px (not the padded 512 px sticker), so edges are sharper
//  - each mask is the median of itself and its neighbours, which removes frame-to-frame flicker
//  - soft anti-aliased edges, and small stray blobs are dropped
//  - a frame where detection misses borrows the nearest good mask (never silently keeps the background)
//  - all frames share one crop around the subject, so it fills the sticker without jittering
object VideoCutout {
  private const val SOURCE_MAX = 768
  private const val CANVAS = 512
  private const val MARGIN = 16f

  fun run(
    ctx: Context, uri: String, startMs: Double, durationMs: Double, fps: Int,
    isCancelled: () -> Boolean, onProgress: (String, Int, Int) -> Unit
  ): List<String> {
    fun check() { if (isCancelled()) throw CodedException("E_CANCELLED", "Cancelled", null) }
    val count = ((durationMs / 1000.0) * fps).toInt().coerceIn(1, 30)
    val segmenter = SubjectSegmentation.getClient(SubjectSegmenterOptions.Builder().enableForegroundConfidenceMask().build())
    val frames = ArrayList<Bitmap>()
    try {
      check()
      SegmentationModel.ensureReady(ctx, segmenter, { onProgress("download", 0, count) }, isCancelled)
      decode(ctx, uri, startMs, fps, count, frames, ::check) { i -> onProgress("read", i, count) }
      if (frames.isEmpty()) throw CodedException("E_FRAMES", "Could not read frames from this video.", null)
      val w = frames[0].width
      val h = frames[0].height

      // 1. confidence mask (0..255) for every frame; null = no subject found in that frame
      val raw = arrayOfNulls<ByteArray>(frames.size)
      for (i in frames.indices) {
        check()
        onProgress("cutout", i + 1, frames.size)
        val result = SegmentationModel.withRetry(isCancelled) {
          Tasks.await(segmenter.process(InputImage.fromBitmap(frames[i], 0)), 30, TimeUnit.SECONDS)
        }
        val buf = result.foregroundConfidenceMask ?: continue
        buf.rewind()
        if (buf.remaining() < w * h) continue
        val mask = ByteArray(w * h)
        var solid = 0
        for (p in 0 until w * h) {
          val v = (buf.get() * 255f).toInt().coerceIn(0, 255)
          if (v > 127) solid++
          mask[p] = v.toByte()
        }
        if (solid >= w * h / 250) raw[i] = mask
      }
      val good = raw.indices.filter { raw[it] != null }
      if (good.isEmpty()) throw CodedException("E_NO_SUBJECT", "No clear person or object was found in this part of the video. Try a different part, or keep the background.", null)
      val filled = Array(frames.size) { i -> raw[i] ?: raw[good.minByOrNull { Math.abs(it - i) }!!]!! }

      // 2. smooth over time, clean the edges, and find the area the subject covers across the whole clip
      val alphas = ArrayList<ByteArray>()
      val box = Rect(w, h, 0, 0)
      for (i in filled.indices) {
        check()
        val alpha = MaskOps.refine(MaskOps.median(filled[maxOf(0, i - 1)], filled[i], filled[minOf(filled.size - 1, i + 1)]), w, h)
        MaskOps.extendBounds(alpha, w, h, box)
        alphas.add(alpha)
      }
      if (box.width() <= 0 || box.height() <= 0) box.set(0, 0, w, h)

      // 3. compose 512x512 stickers. Never enlarge more than 2x past "whole frame fits", to stay sharp.
      val inner = CANVAS - 2 * MARGIN
      val scale = minOf(inner / box.width(), inner / box.height(), 2f * CANVAS / maxOf(w, h))
      val dw = box.width() * scale
      val dh = box.height() * scale
      val dst = RectF((CANVAS - dw) / 2f, (CANVAS - dh) / 2f, (CANVAS + dw) / 2f, (CANVAS + dh) / 2f)
      val paint = Paint(Paint.FILTER_BITMAP_FLAG or Paint.ANTI_ALIAS_FLAG)
      val stamp = System.nanoTime()
      val pixels = IntArray(w * h)
      return frames.indices.map { i ->
        check()
        frames[i].getPixels(pixels, 0, w, 0, 0, w, h)
        val a = alphas[i]
        for (p in pixels.indices) pixels[p] = (pixels[p] and 0x00FFFFFF) or ((a[p].toInt() and 255) shl 24)
        val cut = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        cut.setPixels(pixels, 0, w, 0, 0, w, h)
        val out = Bitmap.createBitmap(CANVAS, CANVAS, Bitmap.Config.ARGB_8888)
        Canvas(out).drawBitmap(cut, box, dst, paint)
        cut.recycle()
        val f = File(ctx.cacheDir, "vcut_" + stamp + "_" + i + ".png")
        FileOutputStream(f).use { out.compress(Bitmap.CompressFormat.PNG, 100, it) }
        out.recycle()
        Uri.fromFile(f).toString()
      }
    } finally {
      frames.forEach { it.recycle() }
      segmenter.close()
    }
  }

  // Frames in time order, all the same size, ARGB_8888, longest side at most SOURCE_MAX.
  private fun decode(ctx: Context, uri: String, startMs: Double, fps: Int, count: Int, into: MutableList<Bitmap>, check: () -> Unit, reading: (Int) -> Unit) {
    val r = MediaMetadataRetriever()
    try {
      r.setDataSource(ctx, Uri.parse(uri))
      fun meta(key: Int) = (r.extractMetadata(key) ?: "0").toIntOrNull() ?: 0
      val vw = meta(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)
      val vh = meta(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)
      val rot = meta(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION)
      val fw = if (rot == 90 || rot == 270) vh else vw
      val fh = if (rot == 90 || rot == 270) vw else vh
      var tw = 0
      var th = 0
      for (i in 0 until count) {
        check()
        reading(i + 1)
        val tUs = ((startMs + i * 1000.0 / fps) * 1000.0).toLong()
        val k = if (fw > 0 && fh > 0) minOf(1f, SOURCE_MAX.toFloat() / maxOf(fw, fh)) else 1f
        val src: Bitmap = (
          if (Build.VERSION.SDK_INT >= 27 && fw > 0 && fh > 0)
            r.getScaledFrameAtTime(tUs, MediaMetadataRetriever.OPTION_CLOSEST, maxOf(1, (fw * k).toInt()), maxOf(1, (fh * k).toInt()))
          else r.getFrameAtTime(tUs, MediaMetadataRetriever.OPTION_CLOSEST)
        ) ?: continue
        if (tw == 0) {
          val s = minOf(1f, SOURCE_MAX.toFloat() / maxOf(src.width, src.height))
          tw = maxOf(1, (src.width * s).toInt())
          th = maxOf(1, (src.height * s).toInt())
        }
        var bmp = if (src.width != tw || src.height != th) Bitmap.createScaledBitmap(src, tw, th, true) else src
        if (bmp !== src) src.recycle()
        if (bmp.config != Bitmap.Config.ARGB_8888) {
          val converted = bmp.copy(Bitmap.Config.ARGB_8888, false)
          bmp.recycle()
          bmp = converted
        }
        into.add(bmp)
      }
    } finally {
      try { r.release() } catch (e: Exception) { }
    }
  }
}

// Plain array maths on 0..255 masks.
object MaskOps {
  fun median(a: ByteArray, b: ByteArray, c: ByteArray): ByteArray {
    val out = ByteArray(b.size)
    for (i in b.indices) {
      val x = a[i].toInt() and 255
      val y = b[i].toInt() and 255
      val z = c[i].toInt() and 255
      out[i] = maxOf(minOf(x, y), minOf(maxOf(x, y), z)).toByte()
    }
    return out
  }

  // Confidence -> alpha with a narrow soft edge, keeping only blobs that are a meaningful part of the subject.
  fun refine(conf: ByteArray, w: Int, h: Int): ByteArray {
    val n = w * h
    val label = IntArray(n)
    val queue = IntArray(n)
    val sizes = ArrayList<Int>()
    fun solid(p: Int) = (conf[p].toInt() and 255) > 127
    for (start in 0 until n) {
      if (label[start] != 0 || !solid(start)) continue
      val id = sizes.size + 1
      var head = 0
      var tail = 0
      label[start] = id
      queue[tail++] = start
      fun visit(q: Int) { if (label[q] == 0 && solid(q)) { label[q] = id; queue[tail++] = q } }
      while (head < tail) {
        val p = queue[head++]
        val x = p % w
        if (x > 0) visit(p - 1)
        if (x < w - 1) visit(p + 1)
        if (p >= w) visit(p - w)
        if (p < n - w) visit(p + w)
      }
      sizes.add(tail)
    }
    val min = (sizes.maxOrNull() ?: 0) / 20
    // Pixels within 2 px of a kept blob may be partly transparent edge pixels; everything else is background.
    val near = BooleanArray(n)
    for (p in 0 until n) {
      val id = label[p]
      if (id == 0 || sizes[id - 1] < min) continue
      val x = p % w
      val y = p / w
      for (yy in maxOf(0, y - 2)..minOf(h - 1, y + 2)) for (xx in maxOf(0, x - 2)..minOf(w - 1, x + 2)) near[yy * w + xx] = true
    }
    val out = ByteArray(n)
    for (p in 0 until n) {
      if (!near[p]) continue
      val t = (((conf[p].toInt() and 255) / 255f - 0.3f) / 0.45f).coerceIn(0f, 1f)
      out[p] = (t * t * (3f - 2f * t) * 255f).toInt().toByte()
    }
    return out
  }

  fun extendBounds(alpha: ByteArray, w: Int, h: Int, box: Rect) {
    for (p in 0 until w * h) {
      if ((alpha[p].toInt() and 255) <= 127) continue
      val x = p % w
      val y = p / w
      if (x < box.left) box.left = x
      if (y < box.top) box.top = y
      if (x + 1 > box.right) box.right = x + 1
      if (y + 1 > box.bottom) box.bottom = y + 1
    }
  }
}
