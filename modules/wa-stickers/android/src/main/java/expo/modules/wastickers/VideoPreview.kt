package expo.modules.wastickers

import android.content.Context
import android.graphics.Bitmap
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Build
import android.os.SystemClock
import expo.modules.kotlin.exception.CodedException
import java.io.File
import java.io.FileOutputStream
import java.util.concurrent.ConcurrentSkipListMap
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicReference

// Small JPEG frames for the trim preview. Exact frames can be slow to decode in long or high-resolution videos, so:
//  - the nearest key frame is delivered first (quick), then the exact frames one by one as they are ready
//  - one decoder at a time, and a request that is no longer wanted stops
//  - it never waits forever: if the decoder stalls, whatever is ready is returned (or an error says why)
object VideoPreview {
  private const val STALL_MS = 10_000L
  private const val TOTAL_MS = 30_000L

  fun run(
    ctx: Context, uri: String, startMs: Double, durationMs: Double, fps: Int, size: Int,
    isCancelled: () -> Boolean, onFrame: (Int, Int, String) -> Unit
  ): List<String> {
    val count = ((durationMs / 1000.0) * fps).toInt().coerceIn(2, 30)
    val frames = ConcurrentSkipListMap<Int, String>()
    val began = SystemClock.elapsedRealtime()
    val lastFrameAt = AtomicLong(began)
    val stop = AtomicBoolean(false)
    val failure = AtomicReference<Throwable?>(null)

    val worker = Thread {
      val r = MediaMetadataRetriever()
      try {
        r.setDataSource(ctx, Uri.parse(uri))
        fun meta(key: Int) = (r.extractMetadata(key) ?: "0").toIntOrNull() ?: 0
        val vw = meta(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)
        val vh = meta(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)
        val rot = meta(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION)
        val fw = if (rot == 90 || rot == 270) vh else vw
        val fh = if (rot == 90 || rot == 270) vw else vh
        val stamp = System.nanoTime()

        fun grab(index: Int, option: Int, tag: String) {
          if (stop.get()) return
          val tUs = ((startMs + index * 1000.0 / fps) * 1000.0).toLong()
          val bmp: Bitmap =
            if (Build.VERSION.SDK_INT >= 27 && fw > 0 && fh > 0) {
              val k = size.toFloat() / maxOf(fw, fh)
              r.getScaledFrameAtTime(tUs, option, maxOf(1, (fw * k).toInt()), maxOf(1, (fh * k).toInt()))
            } else {
              r.getFrameAtTime(tUs, option)?.let { full ->
                val k = size.toFloat() / maxOf(full.width, full.height)
                val small = Bitmap.createScaledBitmap(full, maxOf(1, (full.width * k).toInt()), maxOf(1, (full.height * k).toInt()), true)
                if (small !== full) full.recycle()
                small
              }
            } ?: return
          val f = File(ctx.cacheDir, "vprev_" + stamp + "_" + index + tag + ".jpg")
          FileOutputStream(f).use { bmp.compress(Bitmap.CompressFormat.JPEG, 70, it) }
          bmp.recycle()
          if (stop.get()) return
          val out = Uri.fromFile(f).toString()
          frames[index] = out
          lastFrameAt.set(SystemClock.elapsedRealtime())
          onFrame(index, count, out)
        }

        grab(0, MediaMetadataRetriever.OPTION_CLOSEST_SYNC, "k")
        for (i in 0 until count) {
          if (stop.get()) break
          grab(i, MediaMetadataRetriever.OPTION_CLOSEST, "")
        }
      } catch (e: Throwable) {
        failure.set(e)
      } finally {
        try { r.release() } catch (e: Exception) { }
      }
    }
    worker.isDaemon = true
    worker.start()

    while (worker.isAlive) {
      worker.join(200)
      if (isCancelled()) {
        stop.set(true)
        throw CodedException("E_CANCELLED", "Cancelled", null)
      }
      val now = SystemClock.elapsedRealtime()
      if (now - lastFrameAt.get() > STALL_MS || now - began > TOTAL_MS) break
    }
    stop.set(true)
    if (frames.isEmpty()) {
      throw CodedException("E_FRAMES", "This video is too slow to preview on this phone. You can still try creating the sticker.", failure.get())
    }
    return ArrayList(frames.values)
  }
}
