package com.diceydev.obdbluetooth

import android.content.ClipData
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import androidx.core.content.FileProvider
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream

/**
 * Handles direct Android sharing of rendered ride cards to Instagram Stories
 * (`com.instagram.share.ADD_TO_STORY`), X (`com.twitter.android`), the system share sheet,
 * and MediaStore gallery export.
 */
object RideShareManager {
  const val PACKAGE_INSTAGRAM = "com.instagram.android"
  const val PACKAGE_X = "com.twitter.android"
  const val ACTION_IG_STORY = "com.instagram.share.ADD_TO_STORY"
  const val META_FACEBOOK_APP_ID = "com.diceydev.diceywheels.FACEBOOK_APP_ID"
  const val MIME_PNG = "image/png"

  fun fileProviderAuthority(packageName: String): String = "$packageName.share.fileprovider"

  /**
   * Reads an optional registered Meta/Facebook App ID from AndroidManifest meta-data.
   * Meta's `com.instagram.share.ADD_TO_STORY` rejects package names and requires a numeric App ID.
   */
  fun readFacebookAppId(context: Context): String? {
    val raw = runCatching {
      val info = if (Build.VERSION.SDK_INT >= 33) {
        context.packageManager.getApplicationInfo(
          context.packageName,
          PackageManager.ApplicationInfoFlags.of(PackageManager.GET_META_DATA.toLong())
        )
      } else {
        @Suppress("DEPRECATION")
        context.packageManager.getApplicationInfo(context.packageName, PackageManager.GET_META_DATA)
      }
      @Suppress("DEPRECATION")
      info.metaData?.get(META_FACEBOOK_APP_ID)?.toString()
    }.getOrNull()
    return normalizeFacebookAppId(raw)
  }

  fun normalizeFacebookAppId(raw: String?): String? {
    val trimmed = raw?.trim().orEmpty()
    return trimmed.takeIf { it.isNotEmpty() && it.all(Char::isDigit) }
  }

  fun isPackageInstalled(context: Context, packageName: String): Boolean {
    return runCatching {
      if (Build.VERSION.SDK_INT >= 33) {
        context.packageManager.getPackageInfo(packageName, PackageManager.PackageInfoFlags.of(0))
      } else {
        @Suppress("DEPRECATION")
        context.packageManager.getPackageInfo(packageName, 0)
      }
      true
    }.getOrDefault(false)
  }

  fun getCapabilities(context: Context): Map<String, Boolean> = mapOf(
    "instagramInstalled" to isPackageInstalled(context, PACKAGE_INSTAGRAM),
    "instagramDirectStoryConfigured" to (readFacebookAppId(context) != null),
    "xInstalled" to isPackageInstalled(context, PACKAGE_X)
  )

  fun shareToInstagramStory(
    context: Context,
    imagePath: String,
    isSticker: Boolean,
    topColor: String = "#080A0F",
    bottomColor: String = "#141D2E"
  ): Map<String, Any> {
    val file = resolveImageFile(imagePath)
    val contentUri = FileProvider.getUriForFile(context, fileProviderAuthority(context.packageName), file)
    val facebookAppId = readFacebookAppId(context)

    if (facebookAppId != null) {
      val storyIntent = Intent(ACTION_IG_STORY).apply {
        putExtra("source_application", facebookAppId)
        if (isSticker) {
          type = MIME_PNG
          putExtra("interactive_asset_uri", contentUri)
          putExtra("top_background_color", topColor)
          putExtra("bottom_background_color", bottomColor)
        } else {
          setDataAndType(contentUri, MIME_PNG)
        }
        clipData = ClipData.newRawUri("Dicey Wheels Story", contentUri)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
      }

      if (storyIntent.resolveActivity(context.packageManager) != null) {
        context.grantUriPermission(PACKAGE_INSTAGRAM, contentUri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
        context.startActivity(storyIntent)
        return mapOf("launched" to true, "target" to "instagram", "fallback" to false, "directStory" to true)
      }
    }

    // Without a registered Meta App ID, hand the 9:16 PNG directly to Instagram's ACTION_SEND
    // share sheet (so Instagram never rejects source_application and lets the rider pick Stories).
    val igSendIntent = Intent(Intent.ACTION_SEND).apply {
      type = MIME_PNG
      setPackage(PACKAGE_INSTAGRAM)
      putExtra(Intent.EXTRA_STREAM, contentUri)
      clipData = ClipData.newRawUri("Dicey Wheels Story", contentUri)
      addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
    }
    if (igSendIntent.resolveActivity(context.packageManager) != null) {
      context.grantUriPermission(PACKAGE_INSTAGRAM, contentUri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
      context.startActivity(igSendIntent)
      return mapOf("launched" to true, "target" to "instagram", "fallback" to false, "directStory" to false)
    }

    launchChooser(context, contentUri, null, "Share ride story")
    return mapOf("launched" to true, "target" to "chooser", "fallback" to true, "directStory" to false)
  }

  fun shareToX(
    context: Context,
    imagePath: String,
    caption: String
  ): Map<String, Any> {
    val file = resolveImageFile(imagePath)
    val contentUri = FileProvider.getUriForFile(context, fileProviderAuthority(context.packageName), file)

    val xIntent = Intent(Intent.ACTION_SEND).apply {
      type = MIME_PNG
      setPackage(PACKAGE_X)
      putExtra(Intent.EXTRA_STREAM, contentUri)
      putExtra(Intent.EXTRA_TEXT, caption)
      clipData = ClipData.newRawUri("Dicey Wheels Ride", contentUri)
      addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
    }

    if (xIntent.resolveActivity(context.packageManager) != null) {
      context.grantUriPermission(PACKAGE_X, contentUri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
      context.startActivity(xIntent)
      return mapOf("launched" to true, "target" to "x", "fallback" to false)
    }

    launchChooser(context, contentUri, caption, "Post ride on X")
    return mapOf("launched" to true, "target" to "chooser", "fallback" to true)
  }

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
      throw UnsupportedOperationException("Saving directly to the gallery requires Android 10+; use More apps to save or share.")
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
