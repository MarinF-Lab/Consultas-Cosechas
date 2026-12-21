package cl.elalamo.pesaje

import android.content.Context
import com.google.firebase.firestore.FirebaseFirestore
import kotlinx.coroutines.tasks.await
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/**
 * Un cuartel con su letra identifica una variedad (en manzanas un cuartel tiene varias, una por letra).
 * [anio] es el año de plantación, que el SGA agrega al proyecto: "Vid Tintorera 2012".
 */
data class Sector(val cuartel: String, val letra: String, val variedad: String, val anio: String = "")

/**
 * Cuarteles, letras, variedades y formatos de cada fundo y producto.
 *  - Los cuarteles de cerezas y arándanos se descargan de la configuración de la web
 *    (`config/general` → variedades[].cuarteles[]).
 *  - En el celular se pueden agregar cuarteles y formatos propios (para manzanas y uvas, o cambios).
 */
class Catalogo(ctx: Context) {
    private val archivo = File(ctx.filesDir, "catalogo.json")
    private val datos: JSONObject = try { JSONObject(archivo.readText()) } catch (e: Exception) { JSONObject() }

    private fun clave(fundo: Fundo, producto: Producto) = "${fundo.id}/${producto.id}"

    private fun lista(seccion: String, k: String): JSONArray =
        datos.optJSONObject(seccion)?.optJSONArray(k) ?: JSONArray()

    private fun sectores(seccion: String, k: String): List<Sector> {
        val a = lista(seccion, k)
        return (0 until a.length()).map { a.getJSONObject(it) }.map { Sector(it.getString("c"), it.getString("l"), it.getString("v"), it.optString("a")) }
    }

    fun todos(fundo: Fundo, producto: Producto): List<Sector> =
        (sectores("remotos", clave(fundo, producto)) + sectores("propios", clave(fundo, producto)))
            .distinct()
            .sortedWith(compareBy<Sector>({ ordenNatural(it.cuartel) }, { it.cuartel }, { it.letra }))

    fun cuarteles(fundo: Fundo, producto: Producto) = todos(fundo, producto).map { it.cuartel }.distinct()

    fun letras(fundo: Fundo, producto: Producto, cuartel: String) =
        todos(fundo, producto).filter { it.cuartel == cuartel }.map { it.letra }.distinct()

    fun variedad(fundo: Fundo, producto: Producto, cuartel: String, letra: String): String? =
        todos(fundo, producto).firstOrNull { it.cuartel == cuartel && it.letra == letra }?.variedad

    fun anio(fundo: Fundo, producto: Producto, cuartel: String, letra: String): String =
        todos(fundo, producto).firstOrNull { it.cuartel == cuartel && it.letra == letra }?.anio.orEmpty()

    fun variedades(fundo: Fundo, producto: Producto) = todos(fundo, producto).map { it.variedad }.distinct().sorted()

    fun agregarSector(fundo: Fundo, producto: Producto, s: Sector) {
        val seccion = datos.optJSONObject("propios") ?: JSONObject().also { datos.put("propios", it) }
        val a = seccion.optJSONArray(clave(fundo, producto)) ?: JSONArray().also { seccion.put(clave(fundo, producto), it) }
        a.put(JSONObject().put("c", s.cuartel).put("l", s.letra).put("v", s.variedad).put("a", s.anio))
        guardar()
    }

    fun formatos(producto: Producto): List<String> {
        val a = lista("formatos", producto.id)
        return (producto.formatos + (0 until a.length()).map { a.getString(it) }).distinct()
    }

    fun agregarFormato(producto: Producto, formato: String) {
        val seccion = datos.optJSONObject("formatos") ?: JSONObject().also { datos.put("formatos", it) }
        val a = seccion.optJSONArray(producto.id) ?: JSONArray().also { seccion.put(producto.id, it) }
        a.put(formato)
        guardar()
    }

    /** Descarga los cuarteles de la web (solo productos que la web ya maneja). */
    suspend fun actualizar(db: FirebaseFirestore, fundo: Fundo, producto: Producto) {
        if (producto.borrador) return
        val doc = db.collection(coleccion("config", producto, fundo)).document("general").get().await()
        val variedades = doc.get("variedades") as? List<*> ?: return
        val nuevos = JSONArray()
        for (x in variedades) {
            val v = x as? Map<*, *> ?: continue
            val nombre = (v["nombre"] as? String)?.trim().orEmpty()
            if (nombre.isEmpty()) continue
            for (c in v["cuarteles"] as? List<*> ?: emptyList<Any>()) {
                val s = separar(c?.toString().orEmpty(), nombre) ?: continue
                nuevos.put(JSONObject().put("c", s.cuartel).put("l", s.letra).put("v", s.variedad))
            }
        }
        val seccion = datos.optJSONObject("remotos") ?: JSONObject().also { datos.put("remotos", it) }
        seccion.put(clave(fundo, producto), nuevos)
        guardar()
    }

    private fun guardar() = archivo.writeText(datos.toString())

    companion object {
        private val conLetra = Regex("""^(.*\d)\s*[-\s]?\s*([A-Za-z])$""")

        /** "12-A", "12 A", "12A" → cuartel 12, letra A. "Sector norte" → sin letra. */
        fun separar(texto: String, variedad: String): Sector? {
            val t = texto.trim()
            if (t.isEmpty()) return null
            val m = conLetra.matchEntire(t)
            return if (m != null) Sector(m.groupValues[1].trim(), m.groupValues[2].uppercase(), variedad)
            else Sector(t, "", variedad)
        }

        private val kgAlFinal = Regex("""(\d+(?:[.,]\d+)?)\s*(?:kg)?\s*$""", RegexOption.IGNORE_CASE)

        /** Kilos por unidad del formato, tomados del número final del nombre: "Bins 370" → 370. */
        fun kgFormato(formato: String): Double? =
            kgAlFinal.find(formato.substringAfter(" - "))?.groupValues?.get(1)?.replace(',', '.')?.toDoubleOrNull()

        private fun ordenNatural(s: String) = s.takeWhile { it.isDigit() }.toIntOrNull() ?: Int.MAX_VALUE
    }
}
