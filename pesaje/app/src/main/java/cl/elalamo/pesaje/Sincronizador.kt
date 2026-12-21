package cl.elalamo.pesaje

import android.content.Context
import android.os.Build
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.firestore.FieldValue
import com.google.firebase.firestore.FirebaseFirestore
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withTimeout
import java.util.Locale
import java.util.UUID
import java.util.concurrent.TimeUnit

/**
 * Documento de Firestore `pesajes_lotes/{id}` (formato v2), uno por lote:
 *  cabecera: v, dispositivo, equipo, usuario, fundo, producto, fecha, desde, hasta, cantidad (de registros),
 *            totalCantidad, totalKg, ts
 *  filas:    [{ i, h, p, v, c, r, n, d, f, q, w, e, l, t, g }]
 *            Mismas claves que el detalle compacto de la web (datos.js): i=#, h=hora, p=proyecto,
 *            v=variedad, c=cuartel, r=rut, n=cosechero, d=digitador, f=formato, q=cantidad,
 *            w=peso neto, e=empleador. Extras: l=letra (también va pegada al cuartel), t=tara,
 *            g=grupo de cuadrilla. Cuartel, formato y proyecto con el mismo texto que el SGA.
 */
object FormatoLote {
    const val COLECCION = "pesajes_lotes"
    const val MAXIMO = 100   // lotes chicos: el avance del envío se ve de a 100

    fun redondear(x: Double, decimales: Int = 2): Double =
        String.format(Locale.US, "%.${decimales}f", x).toDouble()

    fun fila(r: Registro, dispositivo: String): Map<String, Any> = linkedMapOf(
        "i" to "$dispositivo-${r.id}",
        "h" to r.hora,
        "p" to r.proyecto,
        "v" to r.variedad,
        "c" to r.cuartel + r.letra,   // como en el SGA: "19A"
        "r" to r.rut,
        "n" to r.cosechero,
        "d" to r.digitador,
        "f" to r.formato,
        "q" to r.cantidad,
        "w" to r.pesoNeto,
        "e" to r.empleador,
        "l" to r.letra,
        "t" to r.tara,
        "g" to r.grupo,
    )

    fun datos(lote: Lote, dispositivo: String, equipo: String): Map<String, Any?> {
        val rs = lote.registros
        val primero = rs.first()
        return mapOf(
            "v" to 2,
            "dispositivo" to dispositivo,
            "equipo" to equipo,
            "usuario" to primero.usuario,
            "fundo" to primero.fundo,
            "producto" to primero.producto,
            "fecha" to primero.fecha,
            "desde" to rs.first().hora,
            "hasta" to rs.last().hora,
            "cantidad" to rs.size,
            "totalCantidad" to redondear(rs.sumOf { it.cantidad }, 3),
            "totalKg" to redondear(rs.sumOf { it.pesoNeto }),
            "filas" to rs.map { fila(it, dispositivo) },
        )
    }
}

/** Envía los registros pendientes en lotes. Se ejecuta en segundo plano cuando hay señal. */
class Sincronizador(ctx: Context, params: WorkerParameters) : CoroutineWorker(ctx, params) {

    override suspend fun doWork(): Result {
        if (FirebaseAuth.getInstance().currentUser == null) return Result.retry()
        val almacen = Almacen.de(applicationContext)
        val db = FirebaseFirestore.getInstance()
        val dispositivo = idDispositivo(applicationContext)
        return try {
            var enviados = 0
            while (true) {
                val lote = almacen.siguienteLote(dispositivo, FormatoLote.MAXIMO) ?: break
                val datos = FormatoLote.datos(lote, dispositivo, equipo()) + ("ts" to FieldValue.serverTimestamp())
                withTimeout(60_000) { db.collection(FormatoLote.COLECCION).document(lote.id).set(datos).await() }
                almacen.marcarEnviado(lote.id)
                enviados += lote.registros.size
                setProgress(androidx.work.workDataOf("enviados" to enviados))   // la pantalla se actualiza
            }
            Result.success()
        } catch (e: Exception) {
            Result.retry()
        }
    }

    companion object {
        private const val PERIODICO = "envio-periodico"
        private const val INMEDIATO = "envio-inmediato"
        private val conSenal = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()

        fun equipo() = "${Build.MANUFACTURER} ${Build.MODEL}"

        /** Identificador corto y fijo de este celular (va en el id de cada lote). */
        fun idDispositivo(ctx: Context): String {
            val prefs = ctx.getSharedPreferences("pesaje", Context.MODE_PRIVATE)
            return prefs.getString("dispositivo", null) ?: UUID.randomUUID().toString().take(8)
                .also { prefs.edit().putString("dispositivo", it).apply() }
        }

        /** Cada 15 minutos (lo mínimo que permite Android), solo con señal. */
        fun programar(ctx: Context) {
            val pedido = PeriodicWorkRequestBuilder<Sincronizador>(15, TimeUnit.MINUTES).setConstraints(conSenal).build()
            WorkManager.getInstance(ctx).enqueueUniquePeriodicWork(PERIODICO, ExistingPeriodicWorkPolicy.KEEP, pedido)
        }

        /** Enviar ahora (botón o al juntar muchos pendientes). Si no hay señal, espera a que la haya. */
        fun enviarAhora(ctx: Context) {
            val pedido = OneTimeWorkRequestBuilder<Sincronizador>().setConstraints(conSenal).build()
            WorkManager.getInstance(ctx).enqueueUniqueWork(INMEDIATO, ExistingWorkPolicy.KEEP, pedido)
        }

        fun estado(ctx: Context) = WorkManager.getInstance(ctx).getWorkInfosForUniqueWorkLiveData(INMEDIATO)
        fun estadoPeriodico(ctx: Context) = WorkManager.getInstance(ctx).getWorkInfosForUniqueWorkLiveData(PERIODICO)
    }
}
