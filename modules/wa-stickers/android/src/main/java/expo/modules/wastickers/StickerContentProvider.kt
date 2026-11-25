package expo.modules.wastickers

import android.content.ContentProvider
import android.content.ContentValues
import android.content.Context
import android.content.UriMatcher
import android.content.res.AssetFileDescriptor
import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileNotFoundException

/**
 * Serves sticker packs to WhatsApp. The URI layout and column names are WhatsApp's fixed contract
 * (https://github.com/WhatsApp/stickers/tree/main/Android); only the storage differs: instead of
 * bundled assets we read packs the user created at runtime from <filesDir>/sticker_packs/.
 *
 *   contents.json                  index written by src/stickerPackHelper.js
 *   <identifier>/<file>.webp|png   sticker and tray images
 */
class StickerContentProvider : ContentProvider() {
  private val matcher = UriMatcher(UriMatcher.NO_MATCH)

  override fun onCreate(): Boolean {
    val auth = authority(context!!)
    matcher.addURI(auth, METADATA, METADATA_CODE)
    matcher.addURI(auth, "$METADATA/*", METADATA_SINGLE_CODE)
    matcher.addURI(auth, "$STICKERS/*", STICKERS_CODE)
    matcher.addURI(auth, "$STICKERS_ASSET/*/*", STICKERS_ASSET_CODE)
    return true
  }

  private fun root() = File(context!!.filesDir, "sticker_packs")

  /** Re-read every time: the app edits packs while WhatsApp may already be holding the provider. */
  private fun readPacks(): List<JSONObject> {
    val f = File(root(), "contents.json")
    if (!f.exists()) return emptyList()
    return try {
      val packs: JSONArray = JSONObject(f.readText()).optJSONArray("sticker_packs") ?: JSONArray()
      (0 until packs.length()).map { packs.getJSONObject(it) }
    } catch (e: Exception) {
      Log.e(TAG, "Unreadable contents.json", e)
      emptyList()
    }
  }

  private fun packCursor(packs: List<JSONObject>, index: JSONObject?): Cursor {
    val cursor = MatrixCursor(arrayOf(
      "sticker_pack_identifier", "sticker_pack_name", "sticker_pack_publisher", "sticker_pack_icon",
      "android_play_store_link", "ios_app_download_link", "sticker_pack_publisher_email",
      "sticker_pack_publisher_website", "sticker_pack_privacy_policy_website",
      "sticker_pack_license_agreement_website", "image_data_version",
      "whatsapp_will_not_cache_stickers", "animated_sticker_pack"
    ))
    for (p in packs) {
      cursor.newRow()
        .add(p.optString("identifier"))
        .add(p.optString("name"))
        .add(p.optString("publisher"))
        .add(p.optString("tray_image_file"))
        .add(index?.optString("android_play_store_link", "") ?: "")
        .add(index?.optString("ios_app_store_link", "") ?: "")
        .add(p.optString("publisher_email"))
        .add(p.optString("publisher_website"))
        .add(p.optString("privacy_policy_website"))
        .add(p.optString("license_agreement_website"))
        .add(p.optString("image_data_version", "1"))
        .add(if (p.optBoolean("avoid_cache", false)) 1 else 0)
        .add(if (p.optBoolean("animated_sticker_pack", false)) 1 else 0)
    }
    cursor.setNotificationUri(context!!.contentResolver, Uri.parse("content://" + authority(context!!) + "/" + METADATA))
    return cursor
  }

  private fun indexObject(): JSONObject? = try {
    File(root(), "contents.json").takeIf { it.exists() }?.let { JSONObject(it.readText()) }
  } catch (e: Exception) { null }

  override fun query(uri: Uri, projection: Array<String>?, selection: String?, selectionArgs: Array<String>?, sortOrder: String?): Cursor {
    return when (matcher.match(uri)) {
      METADATA_CODE -> packCursor(readPacks(), indexObject())
      METADATA_SINGLE_CODE -> {
        val id = uri.lastPathSegment
        packCursor(readPacks().filter { it.optString("identifier") == id }, indexObject())
      }
      STICKERS_CODE -> {
        val id = uri.lastPathSegment
        val cursor = MatrixCursor(arrayOf("sticker_file_name", "sticker_emoji", "sticker_accessibility_text"))
        readPacks().firstOrNull { it.optString("identifier") == id }?.optJSONArray("stickers")?.let { arr ->
          for (i in 0 until arr.length()) {
            val s = arr.getJSONObject(i)
            val emojis = s.optJSONArray("emojis")
            val joined = (0 until (emojis?.length() ?: 0)).joinToString(",") { emojis!!.getString(it) }
            cursor.addRow(arrayOf(s.optString("image_file"), joined, s.optString("accessibility_text", "")))
          }
        }
        cursor.setNotificationUri(context!!.contentResolver, uri)
        cursor
      }
      else -> throw IllegalArgumentException("Unknown URI: $uri")
    }
  }

  override fun openAssetFile(uri: Uri, mode: String): AssetFileDescriptor? {
    if (matcher.match(uri) != STICKERS_ASSET_CODE) return null
    val segments = uri.pathSegments
    if (segments.size != 3) throw IllegalArgumentException("Bad asset URI: $uri")
    val id = segments[1]
    val name = segments[2]

    // Only serve files the pack actually lists (never a path of the caller's choosing).
    val pack = readPacks().firstOrNull { it.optString("identifier") == id } ?: throw FileNotFoundException(uri.toString())
    val listed = name == pack.optString("tray_image_file") ||
      (pack.optJSONArray("stickers")?.let { arr -> (0 until arr.length()).any { arr.getJSONObject(it).optString("image_file") == name } } ?: false)
    if (!listed) throw FileNotFoundException(uri.toString())

    val packDir = File(root(), id).canonicalFile
    val file = File(packDir, name).canonicalFile
    if (file.parentFile != packDir || !file.isFile) throw FileNotFoundException(uri.toString())
    val pfd = ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
    return AssetFileDescriptor(pfd, 0, AssetFileDescriptor.UNKNOWN_LENGTH)
  }

  override fun getType(uri: Uri): String? {
    val a = authority(context!!)
    return when (matcher.match(uri)) {
      METADATA_CODE -> "vnd.android.cursor.dir/vnd.$a.$METADATA"
      METADATA_SINGLE_CODE -> "vnd.android.cursor.item/vnd.$a.$METADATA"
      STICKERS_CODE -> "vnd.android.cursor.dir/vnd.$a.$STICKERS"
      STICKERS_ASSET_CODE -> if (uri.lastPathSegment?.endsWith(".png") == true) "image/png" else "image/webp"
      else -> throw IllegalArgumentException("Unknown URI: $uri")
    }
  }

  override fun insert(uri: Uri, values: ContentValues?): Uri? = throw UnsupportedOperationException("Not supported")
  override fun update(uri: Uri, values: ContentValues?, selection: String?, selectionArgs: Array<String>?): Int = throw UnsupportedOperationException("Not supported")
  override fun delete(uri: Uri, selection: String?, selectionArgs: Array<String>?): Int = throw UnsupportedOperationException("Not supported")

  companion object {
    private const val TAG = "StickerProvider"
    const val METADATA = "metadata"
    const val STICKERS = "stickers"
    const val STICKERS_ASSET = "stickers_asset"
    private const val METADATA_CODE = 1
    private const val METADATA_SINGLE_CODE = 2
    private const val STICKERS_CODE = 3
    private const val STICKERS_ASSET_CODE = 4

    fun authority(context: Context): String = context.packageName + ".stickercontentprovider"
  }
}
