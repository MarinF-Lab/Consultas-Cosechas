package cl.elalamo.pesaje

import android.content.Context
import com.google.firebase.firestore.FirebaseFirestore
import kotlinx.coroutines.tasks.await
import org.json.JSONObject
import java.io.File

/**
 * Nombres de los trabajadores con pulsera, tomados de `enrolamientos` (el último de cada RUT).
 * Se guardan en el celular para funcionar sin señal y se actualizan como máximo cada 6 horas.
 */
class Nombres(ctx: Context) {
    private val archivo = File(ctx.filesDir, "nombres.json")
    @Volatile private var mapa: Map<String, String> = leerArchivo()

    val cantidad get() = mapa.size
    val actualizado get() = if (archivo.exists()) archivo.lastModified() else 0L

    fun de(rut: Rut): String = mapa[rut.cuerpo].orEmpty()

    fun debeActualizar() = System.currentTimeMillis() - actualizado > 6 * 3600_000L

    suspend fun actualizar(db: FirebaseFirestore) {
        val docs = db.collection("enrolamientos").get().await().documents
        val nuevo = HashMap<String, String>()
        for (d in docs.sortedBy { "${it.getString("fecha")} ${it.getString("hora")}" }) {
            val cuerpo = d.getString("cuerpo") ?: continue
            val nombre = d.getString("nombre")?.trim().orEmpty()
            if (nombre.isNotEmpty()) nuevo[cuerpo] = nombre
        }
        mapa = nuevo
        archivo.writeText(JSONObject(nuevo as Map<*, *>).toString())
    }

    private fun leerArchivo(): Map<String, String> = try {
        val o = JSONObject(archivo.readText())
        o.keys().asSequence().associateWith { o.getString(it) }
    } catch (e: Exception) {
        emptyMap()
    }
}
