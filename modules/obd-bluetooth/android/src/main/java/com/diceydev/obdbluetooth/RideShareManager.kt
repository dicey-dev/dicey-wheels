package com.diceydev.obdbluetooth

import android.content.ClipData
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import androidx.core.content.FileProvider
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream

/**
 * Handles native Android sharing of rendered ride cards via the system share sheet
 * and MediaStore gallery export.
 */
object RideShareManager {
  const val MIME_PNG = "image/png"

  fun fileProviderAuthority(packageName: String): String = "$packageName.share.fileprovider"

  fun shareGenericImage(
    context: Context,
    imagePath: String,
    caption: String?
  ): Map<String, Any> {
    val file = resolveImageFile(imagePath)
    val contentUri = FileProvider.getUriForFile(context, fileProviderAuthority(context.packageName), file)
    launchChooser(context, contentUri, caption, "Share ride card")
    return mapOf("launched" to true, "target" to "chooser", "fallback" to false)
  }

  fun saveToGallery(context: Context, imagePath: String, displayName: String): String {
    val file = resolveImageFile(imagePath)
    val safeName = sanitizeFilename(displayName)
    if (Build.VERSION.SDK_INT < 29) {
      throw UnsupportedOperationException("Saving directly to the gallery requires Android 10+; use Share Card to save or share.")
    }
    val values = ContentValues().apply {
      put(MediaStore.Images.Media.DISPLAY_NAME, "$safeName.png")
      put(MediaStore.Images.Media.MIME_TYPE, MIME_PNG)
      put(MediaStore.Images.Media.RELATIVE_PATH, "${Environment.DIRECTORY_PICTURES}/Dicey Wheels")
      put(MediaStore.Images.Media.IS_PENDING, 1)
    }
    val resolver = context.contentResolver
    val uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values)
      ?: throw IllegalStateException("Could not create MediaStore entry")
    try {
      resolver.openOutputStream(uri)?.use { out ->
        FileInputStream(file).use { input -> input.copyTo(out) }
      } ?: throw IllegalStateException("Could not open MediaStore output stream")
      values.clear()
      values.put(MediaStore.Images.Media.IS_PENDING, 0)
      resolver.update(uri, values, null, null)
      return uri.toString()
    } catch (e: Exception) {
      runCatching { resolver.delete(uri, null, null) }
      throw e
    }
  }

  fun copyPickedPhotoToCache(context: Context, sourceUri: Uri): String {
    val dir = File(context.cacheDir, "share_cards").apply { mkdirs() }
    val outFile = File(dir, "picked_bg_${System.currentTimeMillis()}.jpg")
    dir.listFiles { f -> f.name.startsWith("picked_bg_") }
      ?.sortedByDescending { it.lastModified() }
      ?.drop(2)
      ?.forEach { runCatching { it.delete() } }
    context.contentResolver.openInputStream(sourceUri)?.use { input ->
      FileOutputStream(outFile).use { out -> input.copyTo(out) }
    } ?: throw IllegalStateException("Could not read selected photo")
    return Uri.fromFile(outFile).toString()
  }

  fun sanitizeFilename(name: String): String {
    val cleaned = name.lowercase().replace(Regex("[^a-z0-9]+"), "-").trim('-').take(48)
    return if (cleaned.isNotEmpty()) cleaned else "dicey-wheels-ride"
  }

  private fun resolveImageFile(imagePath: String): File {
    val cleaned = if (imagePath.startsWith("file://")) Uri.parse(imagePath).path ?: imagePath else imagePath
    val file = File(cleaned)
    require(file.exists() && file.length() > 0) { "Rendered ride card file not found: $cleaned" }
    return file
  }

  private fun launchChooser(context: Context, contentUri: Uri, caption: String?, title: String) {
    val send = Intent(Intent.ACTION_SEND).apply {
      type = MIME_PNG
      putExtra(Intent.EXTRA_STREAM, contentUri)
      if (!caption.isNullOrBlank()) putExtra(Intent.EXTRA_TEXT, caption)
      clipData = ClipData.newRawUri(title, contentUri)
      addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    }
    val chooser = Intent.createChooser(send, title).apply {
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION)
    }
    context.startActivity(chooser)
  }
}
