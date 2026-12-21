package cl.elalamo.pesaje

import android.content.Context
import com.google.firebase.firestore.FirebaseFirestore
import kotlinx.coroutines.tasks.await
import org.json.JSONObject
import java.io.File

data class Persona(val nombre: String, val empleador: String)

/**
 * Trabajadores con pulsera, tomados de `enrolamientos` (el último de cada RUT): nombre y
 * empleador (contratista). Se guardan en el celular para funcionar sin señal y se actualizan
 * como máximo cada 6 horas.
 */
class Nombres(ctx: Context) {
    private val archivo = File(ctx.filesDir, "personas.json")
    @Volatile private var mapa: Map<String, Persona> = leerArchivo()

    val cantidad get() = mapa.size
    private val actualizado get() = if (archivo.exists()) archivo.lastModified() else 0L

    fun de(rut: Rut): Persona? = mapa[rut.cuerpo]

    fun debeActualizar() = System.currentTimeMillis() - actualizado > 6 * 3600_000L

    suspend fun actualizar(db: FirebaseFirestore) {
        val docs = db.collection("enrolamientos").get().await().documents
        val nuevo = HashMap<String, Persona>()
        for (d in docs.sortedBy { "${it.getString("fecha")} ${it.getString("hora")}" }) {
            val cuerpo = d.getString("cuerpo") ?: continue
            nuevo[cuerpo] = Persona(d.getString("nombre")?.trim().orEmpty(), d.getString("empleador")?.trim().orEmpty())
        }
        mapa = nuevo
        val json = JSONObject()
        for ((k, p) in nuevo) json.put(k, JSONObject().put("n", p.nombre).put("e", p.empleador))
        archivo.writeText(json.toString())
    }

    private fun leerArchivo(): Map<String, Persona> = try {
        val o = JSONObject(archivo.readText())
        o.keys().asSequence().associateWith { k ->
            val p = o.getJSONObject(k)
            Persona(p.optString("n"), p.optString("e"))
        }
    } catch (e: Exception) {
        emptyMap()
    }
}
