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
 * Documento de Firestore `pesajes_lotes/{id}` (formato v1):
 *  cabecera: v, dispositivo, equipo, usuario, fundo, cultivo, balanza, fecha, desde, hasta, cantidad, totalKg, ts
 *  filas:    ["HH:mm:ss|RUT|kgNeto|tara|NOMBRE", ...]   (Firestore no admite listas dentro de listas)
 *  resumen:  { "RUT": { n: NOMBRE, c: cantidad, kg: total } }
 */
object FormatoLote {
    const val COLECCION = "pesajes_lotes"
    const val MAXIMO = 500

    fun kg(x: Double) = String.format(Locale.US, "%.2f", x).toDouble()

    fun datos(lote: Lote, dispositivo: String, equipo: String): Map<String, Any?> {
        val ps = lote.pesajes
        val primero = ps.first()
        val resumen = LinkedHashMap<String, Map<String, Any>>()
        for ((rut, grupo) in ps.groupBy { it.rut }) {
            resumen[rut] = mapOf("n" to grupo.last().nombre, "c" to grupo.size, "kg" to kg(grupo.sumOf { it.kg }))
        }
        return mapOf(
            "v" to 1,
            "dispositivo" to dispositivo,
            "equipo" to equipo,
            "usuario" to primero.usuario,
            "fundo" to primero.fundo,
            "cultivo" to primero.cultivo,
            "balanza" to primero.balanza,
            "fecha" to primero.fecha,
            "desde" to ps.first().hora,
            "hasta" to ps.last().hora,
            "cantidad" to ps.size,
            "totalKg" to kg(ps.sumOf { it.kg }),
            "filas" to ps.map { p ->
                listOf(p.hora, p.rut, "%.2f".format(Locale.US, p.kg), "%.2f".format(Locale.US, p.tara), p.nombre.replace("|", " "))
                    .joinToString("|")
            },
            "resumen" to resumen,
        )
    }
}

/** Envía los pesajes pendientes en lotes. Se ejecuta en segundo plano cuando hay señal. */
class Sincronizador(ctx: Context, params: WorkerParameters) : CoroutineWorker(ctx, params) {

    override suspend fun doWork(): Result {
        if (FirebaseAuth.getInstance().currentUser == null) return Result.retry()
        val almacen = Almacen.de(applicationContext)
        val db = FirebaseFirestore.getInstance()
        val dispositivo = idDispositivo(applicationContext)
        return try {
            while (true) {
                val lote = almacen.siguienteLote(dispositivo, FormatoLote.MAXIMO) ?: break
                val datos = FormatoLote.datos(lote, dispositivo, equipo()) + ("ts" to FieldValue.serverTimestamp())
                withTimeout(60_000) { db.collection(FormatoLote.COLECCION).document(lote.id).set(datos).await() }
                almacen.marcarEnviado(lote.id)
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
    }
}
