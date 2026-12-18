package cl.elalamo.enrolamiento

/** RUT chileno: cuerpo (solo dígitos) y dígito verificador. Se graba como "12345678-5". */
data class Rut(val cuerpo: String, val dv: Char) {
    val texto: String get() = "$cuerpo-$dv"
    val valido: Boolean get() = cuerpo.length in 6..8 && calcularDv(cuerpo) == dv
    val conPuntos: String
        get() = cuerpo.reversed().chunked(3).joinToString(".").reversed() + "-" + dv

    companion object {
        fun calcularDv(cuerpo: String): Char {
            var suma = 0
            var factor = 2
            for (c in cuerpo.reversed()) {
                suma += (c - '0') * factor
                factor = if (factor == 7) 2 else factor + 1
            }
            return when (val r = 11 - suma % 11) {
                11 -> '0'
                10 -> 'K'
                else -> '0' + r
            }
        }

        /** Lo que se escribe en el teclado: "12.345.678-5", "123456785", "12345678k". */
        fun desdeEntrada(texto: String): Rut? {
            val limpio = texto.uppercase().filter { it.isDigit() || it == 'K' }
            if (limpio.length < 7) return null
            val cuerpo = limpio.dropLast(1).trimStart('0')
            if (cuerpo.isEmpty() || !cuerpo.all { it.isDigit() } || cuerpo.length > 8) return null
            return Rut(cuerpo, limpio.last())
        }

        private val conGuion = Regex("""(\d{1,2}\.?\d{3}\.?\d{3})\s*-\s*([\dkK])""")
        private val soloDigitos = Regex("""\d{7,9}""")

        /** Texto leído de una pulsera. */
        fun desdeTexto(texto: String?): Rut? {
            if (texto.isNullOrBlank()) return null
            conGuion.find(texto)?.let {
                return Rut(it.groupValues[1].filter(Char::isDigit).trimStart('0'), it.groupValues[2].uppercase()[0])
            }
            soloDigitos.find(texto.replace(".", ""))?.let { return desdeEntrada(it.value) }
            return null
        }
    }
}
