package cl.elalamo.pesaje

import kotlin.math.abs

/** Un peso enviado por la balanza. [estable] es null cuando la trama no lo indica. */
data class Lectura(val kg: Double, val estable: Boolean?)

/**
 * Interpreta lo que envía el indicador LP7516 por Bluetooth. Admite los formatos habituales:
 *  - "ST,GS,+  12.34kg" / "US,NT,-0.05kg" (ST = estable, US = inestable, OL = sobrecarga)
 *  - "=43.2100" (formato continuo con los dígitos invertidos: equivale a 0012.34)
 *  - Un número suelto: "12.34", "+0012.34 kg"
 */
object LectorPeso {

    private val numero = Regex("""([+-])?\s*(\d+(?:[.,]\d+)?)""")

    fun interpretar(trama: String): Lectura? {
        val t = trama.trim().uppercase()
        if (t.isEmpty() || t.startsWith("OL") || t.contains(",OL")) return null
        if (t.startsWith("=")) {
            val invertido = t.drop(1).trim().reversed()
            val negativo = invertido.startsWith("-") || invertido.endsWith("-")
            val m = numero.find(invertido) ?: return null
            val kg = m.groupValues[2].replace(',', '.').toDoubleOrNull() ?: return null
            return Lectura(if (negativo) -kg else kg, null)
        }
        val m = numero.find(t) ?: return null
        var kg = m.groupValues[2].replace(',', '.').toDoubleOrNull() ?: return null
        if (m.groupValues[1] == "-") kg = -kg
        val unidad = t.substring(m.range.last + 1).trim()
        if (unidad.startsWith("G")) kg /= 1000.0
        if (unidad.startsWith("LB")) kg *= 0.45359237
        val estable = when {
            t.startsWith("ST") -> true
            t.startsWith("US") -> false
            else -> null
        }
        return Lectura(kg, estable)
    }
}

/** Divide el flujo de bytes en tramas: por salto de línea o antes de cada "=". */
class Tramas {
    private val buffer = StringBuilder()

    fun agregar(texto: String): List<String> {
        val salida = ArrayList<String>()
        for (c in texto) {
            when {
                c == '\r' || c == '\n' || c == '\u0002' || c == '\u0003' -> cerrar(salida)
                c == '=' -> { cerrar(salida); buffer.append(c) }
                else -> buffer.append(c)
            }
            if (buffer.length > 64) buffer.clear()   // basura sin separadores
        }
        // En formato "=": la trama se cierra al completar 7 u 8 caracteres.
        if (buffer.startsWith("=") && buffer.length >= 8) cerrar(salida)
        return salida
    }

    private fun cerrar(salida: MutableList<String>) {
        if (buffer.isNotBlank()) salida.add(buffer.toString())
        buffer.clear()
    }
}

/**
 * Decide si el peso está estable. Si la balanza lo indica (ST/US) se usa eso; si no,
 * se considera estable cuando las lecturas no varían más de [tolerancia] durante [msEstable].
 */
class Estabilizador(private val tolerancia: Double = 0.02, private val msEstable: Long = 700) {
    var kg = 0.0; private set
    var estable = false; private set
    private var desde = 0L
    private var referencia = Double.NaN

    fun agregar(l: Lectura, ahora: Long) {
        kg = l.kg
        if (referencia.isNaN() || abs(l.kg - referencia) > tolerancia) {
            referencia = l.kg
            desde = ahora
        }
        estable = l.estable ?: (ahora - desde >= msEstable)
    }
}
