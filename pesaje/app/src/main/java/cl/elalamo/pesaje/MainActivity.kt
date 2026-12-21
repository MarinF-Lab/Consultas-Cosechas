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
import android.text.InputType
import android.view.View
import android.widget.ArrayAdapter
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.appcompat.widget.PopupMenu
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
import java.util.UUID

/**
 * Registro de cosecha que reemplaza al SGA.
 *  1. El digitador acerca su pulsera (una vez por turno).
 *  2. Elige producto, cuartel (se sugieren letra y variedad), formato y cantidad.
 *  3. Acerca la pulsera del cosechero:
 *     - Arándanos: se registra con el peso estable de la balanza Bluetooth.
 *     - Cerezas: se registra solo la cantidad de totes.
 *     - Manzanas y uvas (borrador): se acercan las pulseras de la cuadrilla y al guardar
 *       la cantidad de bins se reparte en partes iguales.
 * Todo se guarda primero en el celular y se envía en lotes.
 */
class MainActivity : AppCompatActivity(), NfcAdapter.ReaderCallback {

    private lateinit var b: ActivityMainBinding
    private val auth = FirebaseAuth.getInstance()
    private val db = FirebaseFirestore.getInstance()
    private lateinit var almacen: Almacen
    private lateinit var nombres: Nombres
    private lateinit var catalogo: Catalogo
    private var nfc: NfcAdapter? = null
    private var balanza: Balanza? = null
    private val captura = Captura()
    private val cuadrilla = ArrayList<Rut>()

    @Volatile private var ultimaSerie = ""
    @Volatile private var ultimaVez = 0L
    private var conectada = false
    private var cargando = false   // evita guardar mientras se llenan los campos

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
        catalogo = Catalogo(this)
        nfc = NfcAdapter.getDefaultAdapter(this)

        b.menu.setOnClickListener { mostrarMenu(it) }
        b.elegirBalanza.setOnClickListener { pedirPermisoYElegir() }
        b.enviar.setOnClickListener {
            Sincronizador.enviarAhora(this)
            b.pendientes.text = "Enviando… (si no hay señal, se enviará al recuperarla)"
        }
        b.exportar.setOnClickListener { exportar() }
        b.cabeceraRegistros.setOnClickListener {
            val abrir = b.detalleRegistros.visibility != View.VISIBLE
            b.detalleRegistros.visibility = if (abrir) View.VISIBLE else View.GONE
            b.flechaRegistros.text = if (abrir) "Ocultar ▴" else "Ver registros ▾"
        }
        b.agregarCuartel.setOnClickListener { agregarCuartel() }
        b.agregarFormato.setOnClickListener { agregarFormato() }
        b.menos.setOnClickListener { cambiarCantidad(-1) }
        b.mas.setOnClickListener { cambiarCantidad(+1) }
        b.fijar.isChecked = prefs.getBoolean("fijar", false)
        b.fijar.setOnCheckedChangeListener { _, v -> prefs.edit().putBoolean("fijar", v).apply() }
        b.guardarCuadrilla.setOnClickListener { guardarCuadrilla() }
        b.limpiarCuadrilla.setOnClickListener { cuadrilla.clear(); mostrarCuadrilla(); indicar() }

        b.producto.setSimpleItems(Producto.entries.map { it.titulo }.toTypedArray())
        b.producto.setOnItemClickListener { _, _, i, _ -> cambiarProducto(Producto.entries[i]) }
        b.cuartel.setOnItemClickListener { _, _, _, _ -> alElegirCuartel() }
        b.letra.setOnItemClickListener { _, _, _, _ -> alElegirLetra() }
        b.variedad.doAfterTextChanged { if (!cargando) { guardar("variedad", it.toString().trim()); indicar() } }
        b.formato.setOnItemClickListener { _, _, _, _ -> guardar("formato_${producto().id}", b.formato.text.toString()); indicar() }

        b.numeroBalanza.setText(prefs.getString("numero", ""))
        b.numeroBalanza.doAfterTextChanged { guardar("numero", it.toString().trim().uppercase()) }
        b.tara.setText(prefs.getString("tara", ""))
        b.tara.doAfterTextChanged { guardar("tara", it.toString().trim()) }

        Sincronizador.estado(this).observe(this) { refrescar() }
        Sincronizador.estadoPeriodico(this).observe(this) { refrescar() }
        Sincronizador.programar(this)
        Sincronizador.enviarAhora(this)

        cargarTurno()
        actualizarListas(forzar = false)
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

    // ---------- Turno ----------

    private fun fundo() = Fundo.de(prefs.getString("fundo", null))
    private fun producto() = Producto.de(prefs.getString("producto", null))
    private fun cuartel() = prefs.getString("cuartel", "").orEmpty()
    private fun letra() = prefs.getString("letra", "").orEmpty()
    private fun variedad() = prefs.getString("variedad", "").orEmpty()
    private fun formato() = prefs.getString("formato_${producto().id}", "").orEmpty()
    private fun cantidad() = prefs.getInt("cantidad", 1)
    private fun digitador() = prefs.getString("digitador", "").orEmpty()
    private fun digitadorRut() = prefs.getString("digitadorRut", "").orEmpty()
    private fun tara() = prefs.getString("tara", "")!!.replace(',', '.').toDoubleOrNull() ?: 0.0
    private fun numeroBalanza() = prefs.getString("numero", "").orEmpty()
        .ifEmpty { prefs.getString("balanzaNombre", "").orEmpty() }

    private fun guardar(clave: String, valor: String) = prefs.edit().putString(clave, valor).apply()

    /** Llena la pantalla con el turno guardado (producto, cuartel, etc.). */
    private fun cargarTurno() {
        cargando = true
        val p = producto()
        b.producto.setText(p.titulo, false)
        val color = ContextCompat.getColor(this, p.color)
        b.encabezado.setBackgroundColor(color)
        window.statusBarColor = color
        b.unidad.text = p.unidad
        b.balanzaCaja.visibility = if (p.usaBalanza) View.VISIBLE else View.GONE
        b.cuadrillaCaja.visibility = if (p.cuadrilla) View.VISIBLE else View.GONE
        b.cuartel.setSimpleItems(catalogo.cuarteles(fundo(), p).toTypedArray())
        b.cuartel.setText(cuartel(), false)
        b.letra.setSimpleItems(catalogo.letras(fundo(), p, cuartel()).toTypedArray())
        b.letra.setText(letra(), false)
        b.variedad.setAdapter(ArrayAdapter(this, android.R.layout.simple_list_item_1, catalogo.variedades(fundo(), p)))
        b.variedad.setText(variedad(), false)
        b.formato.setSimpleItems(catalogo.formatos(p).toTypedArray())
        b.formato.setText(formato(), false)
        b.cantidad.text = cantidad().toString()
        cargando = false
        mostrarCuadrilla()
        refrescar()
        indicar()
    }

    private fun cambiarProducto(p: Producto) {
        if (p == producto()) return
        prefs.edit().putString("producto", p.id).putString("cuartel", "").putString("letra", "")
            .putString("variedad", "").putInt("cantidad", 1).apply()
        cuadrilla.clear()
        captura.cancelar()
        cargarTurno()
        actualizarCuarteles()
    }

    private fun alElegirCuartel() {
        val c = b.cuartel.text.toString()
        val letras = catalogo.letras(fundo(), producto(), c)
        val l = if (letras.size == 1) letras[0] else ""
        prefs.edit().putString("cuartel", c).putString("letra", l)
            .putString("variedad", catalogo.variedad(fundo(), producto(), c, l).orEmpty()).apply()
        cargarTurno()
    }

    private fun alElegirLetra() {
        val l = b.letra.text.toString()
        prefs.edit().putString("letra", l)
            .putString("variedad", catalogo.variedad(fundo(), producto(), cuartel(), l).orEmpty()).apply()
        cargarTurno()
    }

    private fun cambiarCantidad(delta: Int) {
        val n = (cantidad() + delta).coerceIn(1, 99)
        prefs.edit().putInt("cantidad", n).apply()
        b.cantidad.text = n.toString()
        indicar()
    }

    /** Lo que falta para registrar, o null si está todo listo. */
    private fun faltante(): String? = when {
        digitador().isEmpty() -> "Acerca la pulsera del DIGITADOR para iniciar el turno."
        cuartel().isEmpty() -> "Elige el cuartel."
        variedad().isEmpty() -> "Elige o escribe la variedad."
        formato().isEmpty() -> "Elige el formato."
        else -> null
    }

    /** Muestra en la tarjeta de estado qué se espera ahora. */
    private fun indicar() {
        b.subtitulo.text = "Fundo ${fundo().nombre} · Digitador: ${digitador().ifEmpty { "S/D" }}"
        val falta = faltante()
        val p = producto()
        when {
            falta != null -> estado(Tono.NEUTRO, if (digitador().isEmpty()) "Iniciar turno" else "Completa el turno", falta)
            p.usaBalanza && !conectada -> estado(Tono.NEUTRO, "Conecta la balanza", "Toca «Elegir balanza». Antes vincúlala en el Bluetooth del celular.")
            p.cuadrilla -> estado(Tono.LISTO, "Acerca las pulseras de la cuadrilla",
                "${cuadrilla.size} en la cuadrilla · ${cantidad()} ${p.unidad.lowercase()} en partes iguales.\nLuego toca «Guardar cuadrilla».")
            p.usaBalanza -> estado(Tono.LISTO, "Acerca la pulsera del cosechero",
                "${cantidad()} ${p.unidad.lowercase()} · se registra el peso estable de la balanza.")
            else -> estado(Tono.LISTO, "Acerca la pulsera del cosechero", "Se registran ${cantidad()} ${p.unidad.lowercase()}.")
        }
    }

    // ---------- Pulseras ----------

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
                else -> alMarcar(rut)
            }
        }
    }

    private fun alMarcar(rut: Rut) {
        if (digitador().isEmpty() || prefs.getBoolean("esperandoDigitador", false)) {
            fijarDigitador(rut)
            return
        }
        faltante()?.let { vibrar(false); estado(Tono.ERROR, "No se registró ${rut.conPuntos}", it); return }
        val p = producto()
        when {
            p.cuadrilla -> {
                if (cuadrilla.contains(rut)) cuadrilla.remove(rut) else cuadrilla.add(rut)
                vibrar(true)
                mostrarCuadrilla()
                indicar()
            }
            p.usaBalanza -> {
                if (!conectada) { vibrar(false); estado(Tono.ERROR, "Balanza sin conexión", "No se registró ${rut.conPuntos}. Conecta la balanza."); return }
                resolver(captura.alMarcar(rut, SystemClock.elapsedRealtime()))
            }
            else -> registrar(listOf(rut), pesoNeto = 0.0, tara = 0.0)
        }
    }

    private fun fijarDigitador(rut: Rut) {
        val nombre = nombres.de(rut)?.nombre?.ifEmpty { null } ?: rut.texto
        prefs.edit().putString("digitador", nombre).putString("digitadorRut", rut.texto)
            .putBoolean("esperandoDigitador", false).apply()
        vibrar(true)
        indicar()
        if (faltante() == null) estado(Tono.OK, "Digitador: $nombre", "Turno iniciado. Acerca la pulsera del cosechero.")
    }

    private fun mostrarCuadrilla() {
        b.cuadrilla.removeAllViews()
        if (cuadrilla.isEmpty()) {
            b.cuadrilla.addView(fila("Sin pulseras todavía.", R.color.suave))
        }
        for (rut in cuadrilla.toList()) {
            b.cuadrilla.addView(fila("✕  ${rut.conPuntos} · ${nombres.de(rut)?.nombre.orEmpty()}", R.color.texto).apply {
                setOnClickListener { cuadrilla.remove(rut); mostrarCuadrilla(); indicar() }
            })
        }
        b.guardarCuadrilla.isEnabled = cuadrilla.isNotEmpty()
    }

    private fun guardarCuadrilla() {
        faltante()?.let { estado(Tono.ERROR, "No se guardó", it); return }
        if (cuadrilla.isEmpty()) return
        registrar(cuadrilla.toList(), pesoNeto = 0.0, tara = 0.0)
        cuadrilla.clear()
        mostrarCuadrilla()
    }

    // ---------- Registro ----------

    private fun resolver(r: Captura.Resultado) {
        when (r) {
            is Captura.Resultado.Nada -> Unit
            is Captura.Resultado.Esperando ->
                estado(Tono.LISTO, "${r.rut.conPuntos} en espera", "${nombres.de(r.rut)?.nombre.orEmpty()}\n${r.motivo}")
            is Captura.Resultado.Registrar -> registrar(listOf(r.rut), FormatoLote.redondear(r.neto), tara())
        }
    }

    /** Guarda un registro por persona; en cuadrilla la cantidad (y el peso) se reparten en partes iguales. */
    private fun registrar(ruts: List<Rut>, pesoNeto: Double, tara: Double) {
        val p = producto()
        val n = ruts.size
        val grupo = if (n > 1) UUID.randomUUID().toString().take(8) else ""
        val hora = LocalTime.now().format(DateTimeFormatter.ofPattern("HH:mm:ss"))
        val fecha = LocalDate.now().toString()
        val total = cantidad()
        val registros = ruts.map { rut ->
            val persona = nombres.de(rut)
            Registro(
                fecha = fecha, hora = hora, fundo = fundo().id, producto = p.id,
                proyecto = listOf(p.proyecto, variedad(), catalogo.anio(fundo(), p, cuartel(), letra()))
                    .filter { it.isNotEmpty() }.joinToString(" "),
                variedad = variedad(),
                cuartel = cuartel(), letra = letra(), rut = rut.texto,
                cosechero = persona?.nombre.orEmpty(), empleador = persona?.empleador.orEmpty(),
                digitador = digitador(), digitadorRut = digitadorRut(),
                formato = formato().substringAfter(" - "),
                cantidad = FormatoLote.redondear(total.toDouble() / n),
                // Con balanza: el peso medido. Sin balanza: cantidad × kg del formato, como el SGA.
                pesoNeto = FormatoLote.redondear(
                    if (p.usaBalanza) pesoNeto / n else total.toDouble() / n * (Catalogo.kgFormato(formato()) ?: 0.0)
                ),
                tara = tara, balanza = if (p.usaBalanza) numeroBalanza() else "",
                grupo = grupo, usuario = auth.currentUser?.email.orEmpty(),
            )
        }
        lifecycleScope.launch {
            try {
                withContext(Dispatchers.IO) { almacen.agregar(registros) }
            } catch (e: Exception) {
                vibrar(false)
                estado(Tono.ERROR, "No se guardó el registro", e.message.orEmpty())
                return@launch
            }
            vibrar(true)
            val r = registros.first()
            val detalle = if (n > 1) {
                "${registros.joinToString("\n") { "${it.rut} · ${it.cosechero}" }}\n" +
                    "%s %s c/u".format(Locale.US, numero(r.cantidad), p.unidad.lowercase())
            } else {
                val hoy = withContext(Dispatchers.IO) { almacen.totalDelDia(fecha, fundo().id, p.id, r.rut) }
                r.cosechero.ifEmpty { "(sin nombre)" } +
                    (hoy?.let { "\nHoy: ${numero(it.cantidad)} ${p.unidad.lowercase()}" + if (p.usaBalanza) " · %.2f kg".format(Locale.US, it.kg) else "" } ?: "") +
                    if (p.usaBalanza) "\nRetira la caja para la siguiente." else ""
            }
            val titulo = when {
                n > 1 -> "✓ Cuadrilla de $n · $total ${p.unidad.lowercase()}"
                p.usaBalanza -> "✓ %.2f kg · %s".format(Locale.US, r.pesoNeto, Rut.desdeTexto(r.rut)?.conPuntos ?: r.rut)
                else -> "✓ $total ${p.unidad.lowercase()} · ${Rut.desdeTexto(r.rut)?.conPuntos ?: r.rut}"
            }
            estado(Tono.OK, titulo, detalle)
            if (!b.fijar.isChecked && cantidad() != 1) { prefs.edit().putInt("cantidad", 1).apply(); b.cantidad.text = "1" }
            refrescar()
            if (withContext(Dispatchers.IO) { almacen.pendientes() } >= ENVIO_AUTOMATICO) Sincronizador.enviarAhora(this@MainActivity)
        }
    }

    private fun numero(x: Double) = if (x == Math.floor(x)) x.toLong().toString() else "%.2f".format(Locale.US, x)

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
        balanza = Balanza(
            equipo,
            alLeer = { kg, estable, cruda -> runOnUiThread { alPesar(kg, estable, cruda) } },
            alCambiarEstado = { ok, mensaje -> runOnUiThread { alCambiarConexion(ok, mensaje) } },
        ).also { it.iniciar() }
    }

    private fun alCambiarConexion(ok: Boolean, mensaje: String) {
        val antes = conectada
        conectada = ok
        b.balanzaEstado.text = mensaje
        b.balanzaEstado.setTextColor(ContextCompat.getColor(this, if (ok) R.color.verde else R.color.rojo))
        if (!ok) {
            b.peso.text = "— kg"
            b.pesoDetalle.text = ""
        }
        if (ok != antes && captura.enEspera == null) indicar()
    }

    private fun alPesar(bruto: Double, estable: Boolean, cruda: String) {
        val t = tara()
        val neto = bruto - t
        b.peso.text = "%.2f kg".format(Locale.US, neto)
        b.peso.setTextColor(ContextCompat.getColor(this, if (estable) R.color.verde_oscuro else R.color.suave))
        b.pesoDetalle.text = (if (estable) "ESTABLE" else "moviéndose…") +
            if (t != 0.0) " · bruto %.2f · tara %.2f".format(Locale.US, bruto, t) else ""
        b.cruda.text = cruda
        if (producto().usaBalanza) resolver(captura.alPesar(neto, estable, SystemClock.elapsedRealtime()))
    }

    // ---------- Menú ----------

    private fun mostrarMenu(ancla: View) {
        val m = PopupMenu(this, ancla)
        m.menu.add("Cambiar fundo").setOnMenuItemClickListener { cambiarFundo(); true }
        m.menu.add("Cambiar digitador").setOnMenuItemClickListener {
            prefs.edit().putBoolean("esperandoDigitador", true).apply()
            estado(Tono.LISTO, "Cambiar digitador", "Acerca la pulsera del nuevo digitador.")
            true
        }
        m.menu.add("Avance cosecha").setOnMenuItemClickListener { avance(); true }
        m.menu.add("Ranking").setOnMenuItemClickListener { ranking(); true }
        m.menu.add("Actualizar listas").setOnMenuItemClickListener { actualizarListas(forzar = true); true }
        m.menu.add("Salir").setOnMenuItemClickListener { salir(); true }
        m.show()
    }

    private fun cambiarFundo() {
        val fundos = Fundo.entries
        MaterialAlertDialogBuilder(this)
            .setTitle("Fundo")
            .setSingleChoiceItems(fundos.map { it.nombre }.toTypedArray(), fundos.indexOf(fundo())) { d, i ->
                prefs.edit().putString("fundo", fundos[i].id).putString("cuartel", "").putString("letra", "")
                    .putString("variedad", "").apply()
                d.dismiss()
                cargarTurno()
                actualizarCuarteles()
            }
            .show()
    }

    private fun avance() = lifecycleScope.launch {
        val p = producto()
        val filas = withContext(Dispatchers.IO) { almacen.porCuartel(LocalDate.now().toString(), fundo().id, p.id) }
        val texto = if (filas.isEmpty()) "Sin registros hoy." else filas.joinToString("\n") {
            "Cuartel ${it.clave.trim()} (${it.nombre}): ${numero(it.cantidad)} ${p.unidad.lowercase()}" +
                if (p.usaBalanza) " · %.2f kg".format(Locale.US, it.kg) else ""
        } + "\n\nTotal: ${numero(filas.sumOf { it.cantidad })} ${p.unidad.lowercase()}" +
            if (p.usaBalanza) " · %.2f kg".format(Locale.US, filas.sumOf { it.kg }) else ""
        MaterialAlertDialogBuilder(this@MainActivity).setTitle("Avance de hoy · ${p.nombre}")
            .setMessage(texto).setPositiveButton("Cerrar", null).show()
    }

    /** Ranking del día con buscador por nombre o RUT. */
    private fun ranking() = lifecycleScope.launch {
        val p = producto()
        val filas = withContext(Dispatchers.IO) { almacen.porCosechero(LocalDate.now().toString(), fundo().id, p.id) }
            .sortedByDescending { if (p.usaBalanza) it.kg else it.cantidad }
        val lineas = filas.mapIndexed { i, t ->
            "${i + 1}. ${t.nombre.ifEmpty { t.clave }}  ·  ${t.clave}\n     " +
                (if (p.usaBalanza) "%.2f kg · ".format(Locale.US, t.kg) else "") +
                "${numero(t.cantidad)} ${p.unidad.lowercase()} · ${t.registros} registros"
        }
        val buscador = EditText(this@MainActivity).apply {
            hint = "Buscar nombre o RUT"
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS
        }
        val lista = TextView(this@MainActivity).apply {
            textSize = 15f
            setTextColor(ContextCompat.getColor(context, R.color.texto))
            setPadding(0, 16, 0, 0)
        }
        fun filtrar(q: String) {
            val t = q.trim().uppercase().replace(".", "")
            val vistas = if (t.isEmpty()) lineas else lineas.filter { it.uppercase().replace(".", "").contains(t) }
            lista.text = when {
                filas.isEmpty() -> "Sin registros hoy."
                vistas.isEmpty() -> "Nadie coincide con «$q»."
                else -> vistas.joinToString("\n")
            }
        }
        buscador.doAfterTextChanged { filtrar(it.toString()) }
        filtrar("")
        val caja = LinearLayout(this@MainActivity).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(48, 16, 48, 0)
            addView(buscador, LinearLayout.LayoutParams(-1, -2))
            addView(android.widget.ScrollView(context).apply { addView(lista) }, LinearLayout.LayoutParams(-1, -2))
        }
        MaterialAlertDialogBuilder(this@MainActivity).setTitle("Ranking de hoy · ${p.nombre}")
            .setView(caja).setPositiveButton("Cerrar", null).show()
    }

    private fun agregarCuartel() {
        val caja = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(48, 16, 48, 0) }
        fun campo(pista: String, valor: String) = EditText(this).apply {
            hint = pista; setText(valor); inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS
            caja.addView(this)
        }
        val c = campo("Cuartel (ej. 12)", cuartel())
        val l = campo("Letra (opcional, ej. A)", "")
        val v = campo("Variedad", variedad()).apply { inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_WORDS }
        val a = campo("Año de plantación (opcional, ej. 2015)", "").apply { inputType = InputType.TYPE_CLASS_NUMBER }
        MaterialAlertDialogBuilder(this)
            .setTitle("Agregar cuartel · ${producto().nombre}")
            .setView(caja)
            .setPositiveButton("Agregar") { _, _ ->
                val s = Sector(c.text.toString().trim(), l.text.toString().trim().uppercase(), v.text.toString().trim(), a.text.toString().trim())
                if (s.cuartel.isEmpty() || s.variedad.isEmpty()) return@setPositiveButton
                catalogo.agregarSector(fundo(), producto(), s)
                prefs.edit().putString("cuartel", s.cuartel).putString("letra", s.letra).putString("variedad", s.variedad).apply()
                cargarTurno()
            }
            .setNegativeButton("Cancelar", null)
            .show()
    }

    private fun agregarFormato() {
        val campo = EditText(this).apply { hint = "Nombre y kg por unidad, ej. Bins 370"; inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_WORDS }
        val caja = LinearLayout(this).apply { setPadding(48, 16, 48, 0); addView(campo, LinearLayout.LayoutParams(-1, -2)) }
        MaterialAlertDialogBuilder(this)
            .setTitle("Nuevo formato · ${producto().nombre}")
            .setView(caja)
            .setPositiveButton("Agregar") { _, _ ->
                val f = campo.text.toString().trim()
                if (f.isEmpty()) return@setPositiveButton
                catalogo.agregarFormato(producto(), f)
                guardar("formato_${producto().id}", f)
                cargarTurno()
            }
            .setNegativeButton("Cancelar", null)
            .show()
    }

    // ---------- Datos ----------

    private fun refrescar() {
        lifecycleScope.launch {
            val hoy = LocalDate.now().toString()
            val (avance, enviados) = withContext(Dispatchers.IO) { almacen.cantidadDelDia(hoy) to almacen.enviadosDelDia(hoy) }
            val (pendientes, recientes) = withContext(Dispatchers.IO) { almacen.pendientes() to almacen.recientes(30) }
            // xSync: cuántos de los registros de hoy ya llegaron al sistema.
            b.contadores.text = "Avance: $avance\nxSync: $enviados/$avance"
            b.pendientes.text = if (pendientes == 0) "✓ Todo enviado" else "⏳ $pendientes sin enviar"
            b.pendientes.setTextColor(ContextCompat.getColor(this@MainActivity, if (pendientes == 0) R.color.verde else R.color.ambar))
            b.recientes.removeAllViews()
            for (r in recientes) {
                val prod = Producto.de(r.producto)
                b.recientes.addView(fila(
                    "${if (r.enviado) "✓" else "⏳"} ${r.hora.take(5)} · ${prod.nombre} · C ${r.cuartel}${r.letra} · " +
                        "${numero(r.cantidad)} ${prod.unidad.lowercase()}" +
                        (if (prod.usaBalanza) " · %.2f kg".format(Locale.US, r.pesoNeto) else "") +
                        " · ${r.rut} ${r.cosechero}",
                    R.color.texto,
                ))
            }
        }
    }

    private fun fila(texto: String, color: Int) = TextView(this).apply {
        text = texto
        textSize = 14f
        setTextColor(ContextCompat.getColor(context, color))
        setPadding(0, 8, 0, 8)
    }

    /** Nombres (enrolamientos) y cuarteles (configuración de la web). */
    private fun actualizarListas(forzar: Boolean) {
        lifecycleScope.launch {
            if (forzar || nombres.debeActualizar()) try { nombres.actualizar(db) } catch (_: Exception) {}
            actualizarCuarteles()
            if (forzar) estado(Tono.NEUTRO, "Listas actualizadas", "${nombres.cantidad} trabajadores con pulsera · " +
                "${catalogo.cuarteles(fundo(), producto()).size} cuarteles de ${producto().nombre}.")
        }
    }

    private fun actualizarCuarteles() {
        lifecycleScope.launch {
            try {
                catalogo.actualizar(db, fundo(), producto())
                cargarTurno()
            } catch (_: Exception) {
                // Sin señal: se usan los cuarteles guardados.
            }
        }
    }

    private fun exportar() {
        lifecycleScope.launch {
            val hoy = LocalDate.now().toString()
            val dispositivo = Sincronizador.idDispositivo(this@MainActivity)
            val archivo = withContext(Dispatchers.IO) {
                File(cacheDir, "exportar").apply { mkdirs() }.let { dir ->
                    File(dir, "registros_${hoy}_$dispositivo.json").apply { writeText(almacen.exportarJson(hoy, dispositivo)) }
                }
            }
            val uri = FileProvider.getUriForFile(this@MainActivity, "$packageName.archivos", archivo)
            startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).apply {
                type = "application/json"
                putExtra(Intent.EXTRA_STREAM, uri)
                putExtra(Intent.EXTRA_SUBJECT, "Registros $hoy")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }, "Compartir registros de hoy"))
        }
    }

    private fun salir() {
        lifecycleScope.launch {
            val pendientes = withContext(Dispatchers.IO) { almacen.pendientes() }
            if (pendientes > 0) {
                MaterialAlertDialogBuilder(this@MainActivity)
                    .setTitle("Hay $pendientes registros sin enviar")
                    .setMessage("Envíalos antes de cerrar la sesión: sin sesión no se pueden enviar.")
                    .setPositiveButton("Entendido", null)
                    .show()
                return@launch
            }
            balanza?.detener()
            prefs.edit().putString("digitador", "").putString("digitadorRut", "").apply()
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
