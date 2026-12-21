package cl.elalamo.enrolamiento

import android.nfc.FormatException
import android.nfc.NdefMessage
import android.nfc.NdefRecord
import android.nfc.Tag
import android.nfc.TagLostException
import android.nfc.tech.Ndef
import android.nfc.tech.NdefFormatable
import java.io.IOException

class ErrorPulsera(mensaje: String) : Exception(mensaje)

/** Lectura y grabación de texto (NDEF) en las pulseras. */
object Pulsera {

    fun serie(tag: Tag): String = tag.id.joinToString(":") { "%02X".format(it) }

    /** Texto grabado en la pulsera, o null si está vacía o no tiene formato NDEF. */
    fun leer(tag: Tag): String? {
        val ndef = Ndef.get(tag) ?: return null
        return conErrores {
            ndef.use {
                it.connect()
                val msg = it.ndefMessage ?: return@use null
                msg.records.mapNotNull(::textoDe).joinToString(" ").ifBlank { null }
            }
        }
    }

    fun grabar(tag: Tag, texto: String) {
        val msg = NdefMessage(arrayOf(NdefRecord.createTextRecord("es", texto)))
        conErrores {
            val ndef = Ndef.get(tag)
            if (ndef != null) {
                ndef.use {
                    it.connect()
                    if (!it.isWritable) throw ErrorPulsera("La pulsera está bloqueada contra escritura.")
                    if (it.maxSize < msg.byteArrayLength) throw ErrorPulsera("La pulsera no tiene espacio suficiente.")
                    it.writeNdefMessage(msg)
                }
            } else {
                val formateable = NdefFormatable.get(tag)
                    ?: throw ErrorPulsera("Esta pulsera no es compatible: no admite texto NDEF.")
                formateable.use {
                    it.connect()
                    it.format(msg)
                }
            }
        }
    }

    /**
     * Borra el contenido: graba un mensaje NDEF vacío. Si la pulsera no tiene formato NDEF
     * pero lo admite, la formatea vacía.
     */
    fun borrar(tag: Tag) {
        val vacio = NdefMessage(arrayOf(NdefRecord(NdefRecord.TNF_EMPTY, null, null, null)))
        conErrores {
            val ndef = Ndef.get(tag)
            if (ndef != null) {
                ndef.use {
                    it.connect()
                    if (!it.isWritable) throw ErrorPulsera("La pulsera está bloqueada contra escritura: no se puede borrar.")
                    it.writeNdefMessage(vacio)
                }
            } else {
                val formateable = NdefFormatable.get(tag)
                    ?: throw ErrorPulsera("Esta pulsera no es compatible: no admite formato NDEF.")
                formateable.use {
                    it.connect()
                    it.format(vacio)
                }
            }
        }
    }

    private fun textoDe(r: NdefRecord): String? = when {
        r.tnf == NdefRecord.TNF_WELL_KNOWN && r.type.contentEquals(NdefRecord.RTD_TEXT) -> {
            val p = r.payload
            if (p.isEmpty()) "" else {
                val utf16 = (p[0].toInt() and 0x80) != 0
                val idioma = p[0].toInt() and 0x3F
                String(p, 1 + idioma, p.size - 1 - idioma, if (utf16) Charsets.UTF_16 else Charsets.UTF_8)
            }
        }
        r.tnf == NdefRecord.TNF_WELL_KNOWN && r.type.contentEquals(NdefRecord.RTD_URI) -> r.toUri()?.toString()
        r.tnf == NdefRecord.TNF_MIME_MEDIA || r.tnf == NdefRecord.TNF_EXTERNAL_TYPE -> String(r.payload, Charsets.UTF_8)
        else -> null
    }

    private inline fun <T> conErrores(bloque: () -> T): T = try {
        bloque()
    } catch (e: ErrorPulsera) {
        throw e
    } catch (e: TagLostException) {
        throw ErrorPulsera("Se alejó la pulsera antes de terminar. Vuelve a acercarla y mantenla quieta.")
    } catch (e: IOException) {
        throw ErrorPulsera("No se pudo comunicar con la pulsera. Vuelve a acercarla y mantenla quieta.")
    } catch (e: FormatException) {
        throw ErrorPulsera("El contenido de la pulsera tiene un formato inválido.")
    }
}
