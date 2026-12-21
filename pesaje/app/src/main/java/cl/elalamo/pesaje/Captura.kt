package cl.elalamo.pesaje

/**
 * Une la marcación de la pulsera con el peso de la balanza.
 *  - Si al marcar ya hay un peso estable (neto >= [minimo]), se registra de inmediato.
 *  - Si no, la marcación queda en espera [esperaMs] hasta que el peso se estabilice.
 *  - Después de registrar, el peso debe bajar de [minimo] (retirar la caja) antes del siguiente,
 *    para no registrar dos veces la misma caja.
 */
class Captura(private val minimo: Double = 0.3, private val esperaMs: Long = 10_000) {

    sealed class Resultado {
        data class Registrar(val rut: Rut, val neto: Double) : Resultado()
        data class Esperando(val rut: Rut, val motivo: String) : Resultado()
        object Nada : Resultado()
    }

    private var neto = 0.0
    private var estable = false
    private var hayPeso = false
    private var consumido = false
    private var pendiente: Rut? = null
    private var pendienteHasta = 0L

    val enEspera: Rut? get() = pendiente

    fun alPesar(neto: Double, estable: Boolean, ahora: Long): Resultado {
        this.neto = neto
        this.estable = estable
        hayPeso = true
        if (neto < minimo) consumido = false
        val rut = pendiente ?: return Resultado.Nada
        if (ahora > pendienteHasta) { pendiente = null; return Resultado.Nada }
        return intentar(rut)
    }

    fun alMarcar(rut: Rut, ahora: Long): Resultado {
        pendiente = rut
        pendienteHasta = ahora + esperaMs
        return intentar(rut)
    }

    fun cancelar() { pendiente = null }

    fun vencida(ahora: Long): Boolean {
        if (pendiente != null && ahora > pendienteHasta) { pendiente = null; return true }
        return false
    }

    private fun intentar(rut: Rut): Resultado = when {
        !hayPeso -> Resultado.Esperando(rut, "Sin lectura de la balanza.")
        consumido -> Resultado.Esperando(rut, "Retira la caja anterior y pon la nueva.")
        neto < minimo -> Resultado.Esperando(rut, "Pon la caja en la balanza.")
        !estable -> Resultado.Esperando(rut, "Esperando que el peso se estabilice…")
        else -> {
            pendiente = null
            consumido = true
            Resultado.Registrar(rut, neto)
        }
    }
}
