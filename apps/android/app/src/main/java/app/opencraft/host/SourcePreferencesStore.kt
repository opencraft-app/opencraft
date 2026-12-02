package app.opencraft.host

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Hardware-backed Android Keystore AES-GCM store for the selected workspace source.
 * Corrupt or tampered ciphertext fails closed rather than silently substituting a source.
 */
class SourcePreferencesStore(context: Context) {
    private val appContext = context.applicationContext
    private val prefs = appContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    @Synchronized
    fun read(): MobileContentSource {
        val encodedPayload = prefs.getString(MobileContentSource.STORAGE_KEY, null) ?: return MobileContentSource.Bundled
        val separator = encodedPayload.indexOf(':')
        if (separator <= 0) {
            throw ContentSourceException(ContentSourceException.Reason.INVALID)
        }
        val ivBytes = try {
            Base64.decode(encodedPayload.substring(0, separator), Base64.NO_WRAP)
        } catch (e: Exception) {
            throw ContentSourceException(ContentSourceException.Reason.INVALID, e)
        }
        val cipherBytes = try {
            Base64.decode(encodedPayload.substring(separator + 1), Base64.NO_WRAP)
        } catch (e: Exception) {
            throw ContentSourceException(ContentSourceException.Reason.INVALID, e)
        }
        val plaintext = try {
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.DECRYPT_MODE, getOrCreateSecretKey(), GCMParameterSpec(GCM_TAG_BITS, ivBytes))
            String(cipher.doFinal(cipherBytes), Charsets.UTF_8)
        } catch (e: Exception) {
            throw ContentSourceException(ContentSourceException.Reason.STORAGE_FAILED, e)
        }
        return MobileContentSource.decode(plaintext)
    }

    @Synchronized
    fun write(source: MobileContentSource) {
        try {
            val plaintext = source.encode().toByteArray(Charsets.UTF_8)
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.ENCRYPT_MODE, getOrCreateSecretKey())
            val iv = Base64.encodeToString(cipher.iv, Base64.NO_WRAP)
            val encrypted = Base64.encodeToString(cipher.doFinal(plaintext), Base64.NO_WRAP)
            val committed = prefs.edit()
                .putString(MobileContentSource.STORAGE_KEY, "$iv:$encrypted")
                .commit()
            if (!committed) {
                throw ContentSourceException(ContentSourceException.Reason.STORAGE_FAILED)
            }
        } catch (e: ContentSourceException) {
            throw e
        } catch (e: Exception) {
            throw ContentSourceException(ContentSourceException.Reason.STORAGE_FAILED, e)
        }
    }

    private fun getOrCreateSecretKey(): SecretKey {
        val keyStore = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
        val existing = keyStore.getKey(KEY_ALIAS, null) as? SecretKey
        if (existing != null) return existing

        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE)
        val spec = KeyGenParameterSpec.Builder(
            KEY_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build()
        generator.init(spec)
        return generator.generateKey()
    }

    companion object {
        private const val ANDROID_KEYSTORE = "AndroidKeyStore"
        private const val KEY_ALIAS = "opencraft_mobile_content_source_v1"
        private const val PREFS_NAME = "opencraft.mobile.secure_prefs.v1"
        private const val TRANSFORMATION = "AES/GCM/NoPadding"
        private const val GCM_TAG_BITS = 128
    }
}
