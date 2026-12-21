package cl.elalamo.pesaje

import android.annotation.SuppressLint
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothSocket
import android.os.SystemClock
import java.io.IOException
import java.util.UUID

/**
 * Conexión Bluetooth clásica (puerto serie, SPP) con el indicador de la balanza.
 * Lee continuamente, interpreta cada trama y se reconecta sola si se corta.
 */
@SuppressLint("MissingPermission")
class Balanza(
    private val equipo: BluetoothDevice,
    private val alLeer: (kg: Double, estable: Boolean, cruda: String) -> Unit,
    private val alCambiarEstado: (conectada: Boolean, mensaje: String) -> Unit,
) {
    @Volatile private var activa = false
    @Volatile private var socket: BluetoothSocket? = null
    private var hilo: Thread? = null

    fun iniciar() {
        if (activa) return
        activa = true
        hilo = Thread({ bucle() }, "balanza").apply { isDaemon = true; start() }
    }

    fun detener() {
        activa = false
        try { socket?.close() } catch (_: IOException) {}
        hilo?.interrupt()
    }

    private fun bucle() {
        while (activa) {
            alCambiarEstado(false, "Conectando con ${equipo.name ?: equipo.address}…")
            try {
                val s = abrir()
                socket = s
                alCambiarEstado(true, "Conectada: ${equipo.name ?: equipo.address}")
                leer(s)
            } catch (e: IOException) {
                if (activa) alCambiarEstado(false, "Sin conexión con la balanza. Reintentando…")
            } finally {
                try { socket?.close() } catch (_: IOException) {}
                socket = null
            }
            if (activa) try { Thread.sleep(3000) } catch (_: InterruptedException) { return }
        }
        alCambiarEstado(false, "Balanza desconectada")
    }

    private fun abrir(): BluetoothSocket {
        return try {
            equipo.createRfcommSocketToServiceRecord(SPP).also { it.connect() }
        } catch (e: IOException) {
            // Algunos módulos solo aceptan la conexión sin cifrado.
            equipo.createInsecureRfcommSocketToServiceRecord(SPP).also { it.connect() }
        }
    }

    private fun leer(s: BluetoothSocket) {
        val entrada = s.inputStream
        val tramas = Tramas()
        val estabilizador = Estabilizador()
        val buf = ByteArray(256)
        while (activa) {
            val n = entrada.read(buf)
            if (n < 0) throw IOException("fin")
            for (t in tramas.agregar(String(buf, 0, n, Charsets.US_ASCII))) {
                val l = LectorPeso.interpretar(t) ?: continue
                estabilizador.agregar(l, SystemClock.elapsedRealtime())
                alLeer(estabilizador.kg, estabilizador.estable, t)
            }
        }
    }

    companion object {
        val SPP: UUID = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB")
    }
}
