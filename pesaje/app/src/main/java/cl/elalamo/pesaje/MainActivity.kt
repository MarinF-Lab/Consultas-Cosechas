package cl.elalamo.pesaje

import android.Manifest
import android.annotation.SuppressLint
import android.bluetooth.BluetoothManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.ColorStateList
import android.nfc.NfcAdapter
import android.nfc.Tag
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.os.VibrationEffect
import android.os.Vibrator
import android.provider.Settings
import android.view.View
import android.widget.TextView
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.widget.doAfterTextChanged
import androidx.lifecycle.lifecycleScope
import cl.elalamo.pesaje.databinding.ActivityMainBinding
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.firestore.FirebaseFirestore
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.time.LocalDate
import java.time.LocalTime
import java.time.format.DateTimeFormatter
import java.util.Locale

/**
 * Pesaje: la balanza envía el peso por Bluetooth; al acercar la pulsera del trabajador se registra
 * el peso estable con su RUT. Todo se guarda primero en el celular y se envía en lotes.
 */
class MainActivity : AppCompatActivity(), NfcAdapter.ReaderCallback {

    private lateinit var b: ActivityMainBinding
    private val auth = FirebaseAuth.getInstance()
    private val db = FirebaseFirestore.getInstance()
    private lateinit var almacen: Almacen
    private lateinit var nombres: Nombres
    private var nfc: NfcAdapter? = null
    private var balanza: Balanza? = null
    private val captura = Captura()

    @Volatile private var ultimaSerie = ""
    @Volatile private var ultimaVez = 0L
    private var ultimoBruto = 0.0
    private var conectada = false

    private val prefs by lazy { getSharedPreferences("pesaje", Context.MODE_PRIVATE) }

    private val permisoBluetooth = registerForActivityResult(ActivityResultContracts.RequestPermission()) { ok ->
        if (ok) elegirBalanza() else aviso("Sin permiso de Bluetooth no se puede leer la balanza.")
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (auth.currentUser == null) { volverAlLogin(); return }
        b = ActivityMainBinding.inflate(layoutInflater)
        setContentView(b.root)
        almacen = Almacen.de(this)
        nombres = Nombres(this)
        nfc = NfcAdapter.getDefaultAdapter(this)

        b.salir.setOnClickListener { salir() }
        b.elegirBalanza.setOnClickListener { pedirPermisoYElegir() }
        b.enviar.setOnClickListener {
            Sincronizador.enviarAhora(this)
            b.pendientes.text = "Enviando… (si no hay señal, se enviará al recuperarla)"
        }
        b.exportar.setOnClickListener { exportar() }

        b.fundo.check(if (fundo() == "papelucho") b.fundoPapelucho.id else b.fundoCopihue.id)
        b.fundo.addOnButtonCheckedListener { _, id, marcado ->
            if (marcado) guardar("fundo", if (id == b.fundoPapelucho.id) "papelucho" else "copihue")
        }
        b.cultivo.check(if (cultivo() == "arandanos") b.cultivoArandanos.id else b.cultivoCerezas.id)
        b.cultivo.addOnButtonCheckedListener { _, id, marcado ->
            if (marcado) guardar("cultivo", if (id == b.cultivoArandanos.id) "arandanos" else "cerezas")
        }
        b.numeroBalanza.setText(prefs.getString("numero", ""))
        b.numeroBalanza.doAfterTextChanged { guardar("numero", it.toString().trim().uppercase()) }
        b.tara.setText(prefs.getString("tara", ""))
        b.tara.doAfterTextChanged { guardar("tara", it.toString().trim()) }

        Sincronizador.estado(this).observe(this) { refrescar() }
        Sincronizador.programar(this)
        Sincronizador.enviarAhora(this)

        estado(Tono.NEUTRO, "Conecta la balanza", "Toca «Elegir balanza». Antes vincula la balanza en el Bluetooth del celular.")
        refrescar()
        actualizarNombres(forzar = false)
        conectarGuardada()
        vigilarEsperas()
    }

    override fun onResume() {
        super.onResume()
        val adaptador = nfc
        when {
            adaptador == null -> aviso("Este celular no tiene NFC: no puede leer pulseras.")
            !adaptador.isEnabled -> {
                aviso("El NFC está apagado. Toca aquí para activarlo.")
                b.aviso.setOnClickListener { startActivity(Intent(Settings.ACTION_NFC_SETTINGS)) }
            }
            else -> {
                aviso(null)
                val flags = NfcAdapter.FLAG_READER_NFC_A or NfcAdapter.FLAG_READER_NFC_B or
                    NfcAdapter.FLAG_READER_NFC_F or NfcAdapter.FLAG_READER_NFC_V
                adaptador.enableReaderMode(this, this, flags, Bundle().apply {
                    putInt(NfcAdapter.EXTRA_READER_PRESENCE_CHECK_DELAY, 300)
                })
            }
        }
    }

    override fun onPause() {
        super.onPause()
        nfc?.disableReaderMode(this)
    }

    override fun onDestroy() {
        super.onDestroy()
        balanza?.detener()
    }

    // ---------- Configuración ----------

    private fun fundo() = prefs.getString("fundo", "copihue")!!
    private fun cultivo() = prefs.getString("cultivo", "cerezas")!!
    private fun tara() = prefs.getString("tara", "")!!.replace(',', '.').toDoubleOrNull() ?: 0.0
    private fun numeroBalanza() = prefs.getString("numero", "").orEmpty()
        .ifEmpty { prefs.getString("balanzaNombre", "").orEmpty() }

    private fun guardar(clave: String, valor: String) {
        prefs.edit().putString(clave, valor).apply()
        b.subtitulo.text = subtitulo()
    }

    private fun subtitulo() = "Fundo ${fundo().replaceFirstChar { it.uppercase() }} · " +
        (if (cultivo() == "arandanos") "Arándanos" else "Cerezas") +
        numeroBalanza().takeIf { it.isNotEmpty() }?.let { " · Balanza $it" }.orEmpty()

    // ---------- Balanza ----------

    private fun pedirPermisoYElegir() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED
        ) permisoBluetooth.launch(Manifest.permission.BLUETOOTH_CONNECT)
        else elegirBalanza()
    }

    @SuppressLint("MissingPermission")
    private fun elegirBalanza() {
        val adaptador = getSystemService(BluetoothManager::class.java)?.adapter
        if (adaptador == null) { aviso("Este celular no tiene Bluetooth."); return }
        if (!adaptador.isEnabled) {
            aviso("El Bluetooth está apagado. Actívalo y vuelve a elegir la balanza.")
            startActivity(Intent(Settings.ACTION_BLUETOOTH_SETTINGS))
            return
        }
        val equipos = adaptador.bondedDevices.orEmpty().sortedBy { it.name ?: it.address }
        if (equipos.isEmpty()) {
            MaterialAlertDialogBuilder(this)
                .setTitle("No hay equipos vinculados")
                .setMessage("Vincula la balanza en Ajustes > Bluetooth (suele llamarse como en su etiqueta, por ejemplo «L253…»; clave 1234 o 0000) y vuelve aquí.")
                .setPositiveButton("Abrir Bluetooth") { _, _ -> startActivity(Intent(Settings.ACTION_BLUETOOTH_SETTINGS)) }
                .setNegativeButton("Cerrar", null)
                .show()
            return
        }
        MaterialAlertDialogBuilder(this)
            .setTitle("Elige la balanza")
            .setItems(equipos.map { "${it.name ?: "(sin nombre)"}\n${it.address}" }.toTypedArray()) { _, i ->
                val e = equipos[i]
                prefs.edit().putString("balanza", e.address).putString("balanzaNombre", e.name.orEmpty()).apply()
                conectar(e.address)
            }
            .show()
    }

    @SuppressLint("MissingPermission")
    private fun conectarGuardada() {
        val direccion = prefs.getString("balanza", null) ?: return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED
        ) return
        conectar(direccion)
    }

    @SuppressLint("MissingPermission")
    private fun conectar(direccion: String) {
        val adaptador = getSystemService(BluetoothManager::class.java)?.adapter ?: return
        val equipo = try { adaptador.getRemoteDevice(direccion) } catch (e: IllegalArgumentException) { return }
        balanza?.detener()
        b.subtitulo.text = subtitulo()
        balanza = Balanza(
            equipo,
            alLeer = { kg, estable, cruda -> runOnUiThread { alPesar(kg, estable, cruda) } },
            alCambiarEstado = { ok, mensaje -> runOnUiThread { alCambiarConexion(ok, mensaje) } },
        ).also { it.iniciar() }
    }

    private fun alCambiarConexion(ok: Boolean, mensaje: String) {
        conectada = ok
        b.balanzaEstado.text = mensaje
        b.balanzaEstado.setTextColor(ContextCompat.getColor(this, if (ok) R.color.verde else R.color.rojo))
        if (!ok) {
            b.peso.text = "— kg"
            b.pesoDetalle.text = ""
        } else if (captura.enEspera == null) {
            estado(Tono.LISTO, "Acerca la pulsera", "Con la caja sobre la balanza y el peso estable.")
        }
    }

    private fun alPesar(bruto: Double, estable: Boolean, cruda: String) {
        ultimoBruto = bruto
        val t = tara()
        val neto = bruto - t
        b.peso.text = "%.2f kg".format(Locale.US, neto)
        b.peso.setTextColor(ContextCompat.getColor(this, if (estable) R.color.verde_oscuro else R.color.suave))
        b.pesoDetalle.text = (if (estable) "ESTABLE" else "moviéndose…") +
            if (t != 0.0) " · bruto %.2f · tara %.2f".format(Locale.US, bruto, t) else ""
        b.cruda.text = cruda
        resolver(captura.alPesar(neto, estable, SystemClock.elapsedRealtime()))
    }

    // ---------- Pulsera ----------

    override fun onTagDiscovered(tag: Tag) {
        val serie = Pulsera.serie(tag)
        val ahora = SystemClock.elapsedRealtime()
        if (serie == ultimaSerie && ahora - ultimaVez < 2500) return   // la misma pulsera sigue cerca
        ultimaSerie = serie
        ultimaVez = ahora
        val texto = try { Pulsera.leer(tag) } catch (e: ErrorPulsera) {
            runOnUiThread { vibrar(false); estado(Tono.ERROR, "No se pudo leer la pulsera", e.message.orEmpty()) }
            return
        }
        val rut = Rut.desdeTexto(texto)
        runOnUiThread {
            when {
                rut == null -> { vibrar(false); estado(Tono.ERROR, "Pulsera sin RUT", "Contenido: ${texto ?: "vacía"}") }
                !rut.valido -> { vibrar(false); estado(Tono.ERROR, "RUT inválido en la pulsera", rut.conPuntos) }
                !conectada -> { vibrar(false); estado(Tono.ERROR, "Balanza sin conexión", "No se registró ${rut.conPuntos}. Conecta la balanza.") }
                else -> resolver(captura.alMarcar(rut, SystemClock.elapsedRealtime()))
            }
        }
    }

    private fun resolver(r: Captura.Resultado) {
        when (r) {
            is Captura.Resultado.Nada -> Unit
            is Captura.Resultado.Esperando ->
                estado(Tono.LISTO, "${r.rut.conPuntos} en espera", "${nombres.de(r.rut)}\n${r.motivo}")
            is Captura.Resultado.Registrar -> registrar(r.rut, r.neto)
        }
    }

    private fun registrar(rut: Rut, neto: Double) {
        val ahora = LocalTime.now()
        val p = Pesaje(
            rut = rut.texto,
            nombre = nombres.de(rut),
            kg = FormatoLote.kg(neto),
            tara = tara(),
            fecha = LocalDate.now().toString(),
            hora = ahora.format(DateTimeFormatter.ofPattern("HH:mm:ss")),
            balanza = numeroBalanza(),
            fundo = fundo(),
            cultivo = cultivo(),
            usuario = auth.currentUser?.email.orEmpty(),
        )
        lifecycleScope.launch {
            try {
                withContext(Dispatchers.IO) { almacen.agregar(p) }
            } catch (e: Exception) {
                vibrar(false)
                estado(Tono.ERROR, "No se guardó el pesaje", e.message.orEmpty())
                return@launch
            }
            vibrar(true)
            val total = withContext(Dispatchers.IO) { almacen.totalesDelDia(p.fecha).firstOrNull { it.rut == p.rut } }
            estado(
                Tono.OK, "✓ %.2f kg · %s".format(Locale.US, p.kg, rut.conPuntos),
                p.nombre.ifEmpty { "(sin nombre)" } +
                    (total?.let { "\nHoy: ${it.cantidad} pesajes · %.2f kg".format(Locale.US, it.kg) } ?: "") +
                    "\nRetira la caja para el siguiente."
            )
            refrescar()
            if (withContext(Dispatchers.IO) { almacen.pendientes() } >= ENVIO_AUTOMATICO) Sincronizador.enviarAhora(this@MainActivity)
        }
    }

    /** Si una marcación en espera vence sin peso estable, se avisa. */
    private fun vigilarEsperas() {
        lifecycleScope.launch {
            while (true) {
                delay(1000)
                val rut = captura.enEspera
                if (rut != null && captura.vencida(SystemClock.elapsedRealtime())) {
                    vibrar(false)
                    estado(Tono.ERROR, "No se registró ${rut.conPuntos}", "No hubo peso estable a tiempo. Vuelve a acercar la pulsera.")
                }
            }
        }
    }

    // ---------- Datos ----------

    private fun refrescar() {
        b.subtitulo.text = subtitulo()
        lifecycleScope.launch {
            val hoy = LocalDate.now().toString()
            val (totales, pendientes, recientes) = withContext(Dispatchers.IO) {
                Triple(almacen.totalesDelDia(hoy), almacen.pendientes(), almacen.recientes(30))
            }
            b.resumenHoy.text = "${totales.sumOf { it.cantidad }} pesajes · %.2f kg · ${totales.size} trabajadores"
                .format(Locale.US, totales.sumOf { it.kg })
            b.pendientes.text = if (pendientes == 0) "✓ Todo enviado" else "Pendientes de enviar: $pendientes"
            b.recientes.removeAllViews()
            for (p in recientes) {
                b.recientes.addView(TextView(this@MainActivity).apply {
                    text = "${if (p.enviado) "✓" else "⏳"} ${p.hora.take(5)} · %.2f kg · ${p.rut} · ${p.nombre}".format(Locale.US, p.kg)
                    textSize = 14f
                    setTextColor(ContextCompat.getColor(context, R.color.texto))
                    setPadding(0, 8, 0, 8)
                })
            }
        }
    }

    private fun actualizarNombres(forzar: Boolean) {
        mostrarInfoNombres()
        if (!forzar && !nombres.debeActualizar()) return
        lifecycleScope.launch {
            try {
                nombres.actualizar(db)
            } catch (_: Exception) {
                // Sin señal: se usan los nombres guardados.
            }
            mostrarInfoNombres()
        }
    }

    private fun mostrarInfoNombres() {
        b.infoNombres.text = if (nombres.cantidad == 0) "Nombres de trabajadores: aún no descargados (se registran solo con RUT)."
        else "Nombres de trabajadores: ${nombres.cantidad} con pulsera."
    }

    private fun exportar() {
        lifecycleScope.launch {
            val hoy = LocalDate.now().toString()
            val archivo = withContext(Dispatchers.IO) {
                File(cacheDir, "exportar").apply { mkdirs() }.let { dir ->
                    File(dir, "pesajes_${hoy}_${Sincronizador.idDispositivo(this@MainActivity)}.json")
                        .apply { writeText(almacen.exportarJson(hoy)) }
                }
            }
            val uri = FileProvider.getUriForFile(this@MainActivity, "$packageName.archivos", archivo)
            startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).apply {
                type = "application/json"
                putExtra(Intent.EXTRA_STREAM, uri)
                putExtra(Intent.EXTRA_SUBJECT, "Pesajes $hoy")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }, "Compartir pesajes de hoy"))
        }
    }

    private fun salir() {
        lifecycleScope.launch {
            val pendientes = withContext(Dispatchers.IO) { almacen.pendientes() }
            if (pendientes > 0) {
                MaterialAlertDialogBuilder(this@MainActivity)
                    .setTitle("Hay $pendientes pesajes sin enviar")
                    .setMessage("Envíalos antes de cerrar la sesión: sin sesión no se pueden enviar.")
                    .setPositiveButton("Entendido", null)
                    .show()
                return@launch
            }
            balanza?.detener()
            auth.signOut()
            volverAlLogin()
        }
    }

    // ---------- Apariencia ----------

    private enum class Tono(val fondo: Int, val texto: Int) {
        NEUTRO(R.color.tarjeta, R.color.texto),
        LISTO(R.color.verde_claro, R.color.verde_oscuro),
        OK(R.color.verde, android.R.color.white),
        ERROR(R.color.rojo_claro, R.color.rojo),
    }

    private fun estado(tono: Tono, titulo: String, detalle: String) {
        b.estadoCaja.setCardBackgroundColor(ColorStateList.valueOf(ContextCompat.getColor(this, tono.fondo)))
        b.estado.text = titulo
        b.estadoDetalle.text = detalle
        b.estado.setTextColor(ContextCompat.getColor(this, tono.texto))
        b.estadoDetalle.setTextColor(ContextCompat.getColor(this, tono.texto))
    }

    private fun aviso(texto: String?) {
        b.aviso.text = texto
        b.aviso.visibility = if (texto == null) View.GONE else View.VISIBLE
        if (texto == null) b.aviso.setOnClickListener(null)
    }

    @Suppress("DEPRECATION")
    private fun vibrar(ok: Boolean) {
        val v = getSystemService(Vibrator::class.java) ?: return
        v.vibrate(
            if (ok) VibrationEffect.createOneShot(120, VibrationEffect.DEFAULT_AMPLITUDE)
            else VibrationEffect.createWaveform(longArrayOf(0, 200, 120, 200), -1)
        )
    }

    private fun volverAlLogin() {
        startActivity(Intent(this, LoginActivity::class.java))
        finish()
    }

    companion object {
        /** Al juntar esta cantidad de pendientes se envía sin esperar los 15 minutos. */
        const val ENVIO_AUTOMATICO = 200
    }
}
