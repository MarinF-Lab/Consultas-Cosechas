package cl.elalamo.enrolamiento

import com.google.firebase.firestore.FirebaseFirestore
import kotlinx.coroutines.tasks.await
import java.util.TreeSet

class Persona(var nombre: String) {
    val contratistas = TreeSet<String>()
}

/**
 * Trabajadores ya registrados en Consultas Cosechas (Fundo Copihue), tomados del resumen
 * de cada día cargado en cerezas y arándanos. Se usa para sugerir nombre y contratista.
 */
class Directorio(val personas: Map<String, Persona>, val contratistas: Set<String>) {

    fun buscar(rut: Rut): Persona? = personas[rut.cuerpo]

    companion object {
        private const val SIN_ASIGNAR = "(Sin asignar)"
        private val COLECCIONES = listOf("cargas", "arandanos_cargas")

        suspend fun cargar(db: FirebaseFirestore): Directorio {
            val personas = HashMap<String, Persona>()
            val contratistas = TreeSet<String>()
            for (nombreColeccion in COLECCIONES) {
                val docs = db.collection(nombreColeccion).get().await().documents.sortedBy { it.id }
                for (d in docs) {
                    val stats = d.get("stats") as? Map<*, *> ?: continue
                    val trab = stats["trab"] as? List<*> ?: continue
                    for (x in trab) {
                        val m = x as? Map<*, *> ?: continue
                        val nombre = (m["n"] as? String).orEmpty().trim()
                        if (nombre == SIN_ASIGNAR) continue
                        val cuerpo = (m["r"] as? String).orEmpty().substringBefore('-').filter(Char::isDigit).trimStart('0')
                        if (cuerpo.isEmpty()) continue
                        val p = personas.getOrPut(cuerpo) { Persona(nombre) }
                        if (nombre.isNotEmpty()) p.nombre = nombre
                        val c = (m["c"] as? String).orEmpty().trim()
                        if (c.isNotEmpty() && c != SIN_ASIGNAR) {
                            p.contratistas.add(c)
                            contratistas.add(c)
                        }
                    }
                }
            }
            return Directorio(personas, contratistas)
        }
    }
}
