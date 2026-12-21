package cl.elalamo.enrolamiento

import android.content.Context
import android.content.Intent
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
import android.widget.ArrayAdapter
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.widget.doAfterTextChanged
import androidx.lifecycle.lifecycleScope
import cl.elalamo.enrolamiento.databinding.ActivityMainBinding
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.firestore.FieldValue
import com.google.firebase.firestore.FirebaseFirestore
import kotlinx.coroutines.launch
import kotlinx.coroutines.tasks.await
import java.time.LocalDate
import java.time.LocalTime
import java.time.format.DateTimeFormatter

/**
 * Grabar: se fija el contratista (empleador), se escribe el RUT (el nombre se sugiere y se puede corregir)
 * y al acercar la pulsera se graba el RUT, se verifica y se registra el ingreso en Firestore.
 * Leer: muestra lo que tiene grabado una pulsera y su último enrolamiento.
 */
class MainActivity : AppCompatActivity(), NfcAdapter.ReaderCallback {

    private lateinit var b: ActivityMainBinding
    private val auth = FirebaseAuth.getInstance()
    private val db = FirebaseFirestore.getInstance()
    private var nfc: NfcAdapter? = null
    private var directorio: Directorio? = null

    /** Lo que se grabará en la próxima pulsera; null si falta algún dato. */
    private data class Pedido(val rut: Rut, val nombre: String, val nombreRegistro: String?, val empleador: String)

    @Volatile private var pedido: Pedido? = null
    @Volatile private var modoGrabar = true
    @Volatile private var modoFormatear = false
    private var borradas = 0
    @Volatile private var ultimaSerie = ""
    @Volatile private var ultimaVez = 0L

    private var nombreSugerido = ""     // nombre puesto automáticamente desde el directorio
    private var grabadas = 0

    private val prefs by lazy { getSharedPreferences("enrolamiento", Context.MODE_PRIVATE) }
    private val fmtFecha = DateTimeFormatter.ofPattern("dd-MM-yyyy")

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (auth.currentUser == null) { volverAlLogin(); return }
        b = ActivityMainBinding.inflate(layoutInflater)
        setContentView(b.root)
        nfc = NfcAdapter.getDefaultAdapter(this)

        b.salir.setOnClickListener {
            auth.signOut()
            volverAlLogin()
        }
        b.modo.addOnButtonCheckedListener { _, id, marcado ->
            if (!marcado) return@addOnButtonCheckedListener
            modoGrabar = id == b.modoGrabar.id
            modoFormatear = id == b.modoFormatear.id
            b.panelGrabar.visibility = if (modoGrabar) View.VISIBLE else View.GONE
            b.panelLeer.visibility = if (id == b.modoLeer.id) View.VISIBLE else View.GONE
            b.panelFormatear.visibility = if (modoFormatear) View.VISIBLE else View.GONE
        }

        b.empleador.setText(prefs.getString("empleador", ""))
        b.empleador.doAfterTextChanged {
            prefs.edit().putString("empleador", empleador()).apply()
            actualizarPedido()
        }
        b.rut.doAfterTextChanged { alCambiarRut() }
        b.nombre.doAfterTextChanged { actualizarPedido() }

        actualizarSugerencias()
        actualizarPedido()
        cargarDirectorio()
    }

    override fun onResume() {
        super.onResume()
        val adaptador = nfc
        when {
            adaptador == null -> aviso("Este celular no tiene NFC: no puede leer ni grabar pulseras.")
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

    // ---------- Datos del formulario ----------

    private fun empleador() = b.empleador.text.toString().trim().uppercase()
    private fun nombre() = b.nombre.text.toString().trim().uppercase()

    private fun cargarDirectorio() {
        lifecycleScope.launch {
            try {
                directorio = Directorio.cargar(db)
                actualizarSugerencias()
                alCambiarRut()
            } catch (e: Exception) {
                aviso("No se pudo leer la lista de trabajadores: ${e.message}. Igual puedes grabar.")
            }
        }
    }

    private fun actualizarSugerencias() {
        val usados = prefs.getStringSet("empleadores", emptySet()).orEmpty()
        val lista = (usados + directorio?.contratistas.orEmpty()).toSortedSet().toList()
        b.empleador.setAdapter(ArrayAdapter(this, android.R.layout.simple_list_item_1, lista))
    }

    private fun alCambiarRut() {
        val texto = b.rut.text.toString()
        val rut = Rut.desdeEntrada(texto)
        b.rutCaja.error = null
        b.rutInfo.visibility = View.GONE
        var sugerido = ""
        if (rut != null && !rut.valido) {
            b.rutCaja.error = "Dígito verificador incorrecto (para ${rut.cuerpo} debería ser ${Rut.calcularDv(rut.cuerpo)})"
        } else if (rut != null) {
            val persona = directorio?.buscar(rut)
            sugerido = persona?.nombre.orEmpty()
            info(
                if (persona != null) "Registrado en cosechas: ${persona.nombre}" +
                    persona.contratistas.takeIf { it.isNotEmpty() }?.joinToString(", ", " · ").orEmpty()
                else if (directorio == null) "Cargando lista de trabajadores…"
                else "No aparece en los registros de cosecha de Copihue."
            )
            buscarEnrolamientoPrevio(rut)
        }
        // El nombre se reemplaza solo si estaba vacío o lo habíamos puesto nosotros.
        val actual = nombre()
        if (actual.isEmpty() || actual == nombreSugerido) {
            nombreSugerido = sugerido
            b.nombre.setText(sugerido)
        }
        actualizarPedido()
    }

    private fun info(texto: String) {
        b.rutInfo.text = texto
        b.rutInfo.visibility = View.VISIBLE
    }

    private fun buscarEnrolamientoPrevio(rut: Rut) {
        lifecycleScope.launch {
            val previo = try { ultimoEnrolamiento(rut) } catch (e: Exception) { null } ?: return@launch
            if (Rut.desdeEntrada(b.rut.text.toString()) != rut) return@launch
            info(b.rutInfo.text.toString() + "\nYa tiene pulsera: $previo")
        }
    }

    /** "grabada el 18-12-2026 08:15 con EMPLEADOR (NOMBRE)" o null si nunca se enroló. */
    private suspend fun ultimoEnrolamiento(rut: Rut): String? {
        val docs = db.collection(COLECCION).whereEqualTo("cuerpo", rut.cuerpo).get().await().documents
        val d = docs.maxByOrNull { "${it.getString("fecha")} ${it.getString("hora")}" } ?: return null
        val fecha = d.getString("fecha")?.let { LocalDate.parse(it).format(fmtFecha) }.orEmpty()
        return "grabada el $fecha ${d.getString("hora").orEmpty()} con ${d.getString("empleador").orEmpty()}" +
            " (${d.getString("nombre").orEmpty()})" + if (docs.size > 1) " · ${docs.size} grabaciones" else ""
    }

    private fun actualizarPedido() {
        val rut = Rut.desdeEntrada(b.rut.text.toString())
        val emp = empleador()
        val nom = nombre()
        pedido = null
        when {
            emp.isEmpty() -> estado(Tono.NEUTRO, "Escribe el contratista", "Queda fijo para todos los RUT que grabes después.")
            b.rut.text.isNullOrBlank() -> estado(Tono.NEUTRO, "Escribe el RUT", "Contratista: $emp")
            rut == null -> estado(Tono.NEUTRO, "RUT incompleto", "Escribe el RUT con su dígito verificador.")
            !rut.valido -> estado(Tono.ERROR, "Revisa el RUT", "El dígito verificador no corresponde.")
            nom.isEmpty() -> estado(Tono.NEUTRO, "Escribe el nombre", "RUT ${rut.conPuntos}")
            else -> {
                pedido = Pedido(rut, nom, directorio?.buscar(rut)?.nombre, emp)
                estado(Tono.LISTO, "Acerca la pulsera para grabar", "${rut.texto} · $nom\nContratista: $emp")
            }
        }
    }

    // ---------- NFC ----------

    override fun onTagDiscovered(tag: Tag) {
        val serie = Pulsera.serie(tag)
        val ahora = SystemClock.elapsedRealtime()
        if (serie == ultimaSerie && ahora - ultimaVez < 2500) return   // la misma pulsera sigue cerca
        ultimaSerie = serie
        ultimaVez = ahora

        if (modoFormatear) {
            formatear(tag, serie)
            return
        }
        if (!modoGrabar) {
            val texto = try { Pulsera.leer(tag) } catch (e: ErrorPulsera) {
                runOnUiThread { mostrarLectura(null, serie, e.message) }
                return
            }
            runOnUiThread { mostrarLectura(texto, serie, null) }
            return
        }

        val p = pedido
        if (p == null) {
            val texto = try { Pulsera.leer(tag) } catch (e: ErrorPulsera) { null }
            runOnUiThread {
                vibrar(false)
                estado(Tono.ERROR, "Faltan datos para grabar",
                    "Esta pulsera tiene: ${texto ?: "nada grabado"}.\nCompleta contratista, RUT y nombre, y vuelve a acercarla.")
            }
            return
        }
        try {
            val anterior = try { Pulsera.leer(tag) } catch (e: ErrorPulsera) { null }
            Pulsera.grabar(tag, p.rut.texto)
            val verificado = Pulsera.leer(tag)
            if (Rut.desdeTexto(verificado) != p.rut) throw ErrorPulsera("La verificación falló: la pulsera quedó con “${verificado ?: "nada"}”. Vuelve a intentarlo.")
            pedido = null   // que la siguiente pulsera no reciba el mismo RUT
            runOnUiThread { grabada(p, serie, anterior) }
        } catch (e: ErrorPulsera) {
            ultimaSerie = ""   // permitir reintentar de inmediato
            runOnUiThread {
                vibrar(false)
                estado(Tono.ERROR, "No se grabó la pulsera", e.message.orEmpty())
            }
        }
    }

    private fun grabada(p: Pedido, serie: String, anterior: String?) {
        vibrar(true)
        val ahora = LocalTime.now().format(DateTimeFormatter.ofPattern("HH:mm"))
        val datos = hashMapOf(
            "rut" to p.rut.texto,
            "cuerpo" to p.rut.cuerpo,
            "nombre" to p.nombre,
            "nombreRegistro" to p.nombreRegistro,
            "empleador" to p.empleador,
            "fecha" to LocalDate.now().toString(),
            "hora" to ahora,
            "ts" to FieldValue.serverTimestamp(),
            "serie" to serie,
            "anterior" to anterior,
            "fundo" to "copihue",
            "usuario" to auth.currentUser?.email,
            "dispositivo" to "${Build.MANUFACTURER} ${Build.MODEL}",
        )
        val fila = filaReciente("⏳ $ahora · ${p.rut.conPuntos} · ${p.nombre} · ${p.empleador}")
        // Con o sin señal: Firestore lo guarda en el celular y lo envía al reconectar.
        db.collection(COLECCION).add(datos)
            .addOnSuccessListener { fila.text = fila.text.toString().replaceFirst("⏳", "✓") }
            .addOnFailureListener { e -> fila.text = fila.text.toString().replaceFirst("⏳", "✗") + "\n  Error al guardar: ${e.message}" }

        val usados = prefs.getStringSet("empleadores", emptySet()).orEmpty() + p.empleador
        prefs.edit().putStringSet("empleadores", usados).apply()
        actualizarSugerencias()

        grabadas++
        b.contador.text = "Grabadas en esta sesión: $grabadas"
        nombreSugerido = ""
        b.rut.setText("")
        b.nombre.setText("")
        b.rut.requestFocus()
        val antes = anterior?.takeIf { Rut.desdeTexto(it) != p.rut }?.let { "\nAntes tenía: $it" }.orEmpty()
        estado(Tono.OK, "✓ Grabada: ${p.rut.conPuntos}", "${p.nombre} · ${p.empleador}$antes\nEscribe el siguiente RUT.")
    }

    // ---------- Formatear ----------

    /** Lee lo que tiene la pulsera, la borra y comprueba que quedó vacía. */
    private fun formatear(tag: Tag, serie: String) {
        val anterior = try { Pulsera.leer(tag) } catch (e: ErrorPulsera) { null }
        try {
            Pulsera.borrar(tag)
            val despues = Pulsera.leer(tag)
            if (despues != null) throw ErrorPulsera("La comprobación falló: la pulsera aún tiene “$despues”. Vuelve a intentarlo.")
        } catch (e: ErrorPulsera) {
            ultimaSerie = ""   // permitir reintentar de inmediato
            runOnUiThread {
                vibrar(false)
                colorearFormateo(Tono.ERROR)
                b.formateoTitulo.text = "No se borró la pulsera"
                b.formateoDetalle.text = e.message.orEmpty() + (anterior?.let { "\nContenido actual: $it" } ?: "")
            }
            return
        }
        runOnUiThread { borrada(anterior, serie) }
    }

    private fun borrada(anterior: String?, serie: String) {
        vibrar(true)
        val rut = Rut.desdeTexto(anterior)
        val nombre = rut?.let { directorio?.buscar(it)?.nombre }.orEmpty()
        val quien = when {
            rut != null -> rut.conPuntos + if (nombre.isNotEmpty()) " · $nombre" else ""
            anterior != null -> anterior
            else -> "estaba vacía"
        }
        colorearFormateo(Tono.OK)
        b.formateoTitulo.text = "✓ Borrada: $quien"
        b.formateoDetalle.text = "Serie: $serie\nAcerca la siguiente pulsera."
        borradas++
        b.contadorFormateo.text = "Borradas en esta sesión: $borradas"
        val ahora = LocalTime.now().format(DateTimeFormatter.ofPattern("HH:mm"))
        b.recientesFormateo.addView(TextView(this).apply {
            text = "$ahora · $quien"
            textSize = 14f
            setTextColor(ContextCompat.getColor(context, R.color.texto))
            setPadding(0, 10, 0, 10)
        }, 0)
        // Registro de auditoría: con o sin señal, Firestore lo envía al reconectar.
        db.collection(COLECCION_FORMATEOS).add(hashMapOf(
            "rutAnterior" to rut?.texto,
            "contenidoAnterior" to anterior,
            "nombre" to nombre.ifEmpty { null },
            "fecha" to LocalDate.now().toString(),
            "hora" to ahora,
            "ts" to FieldValue.serverTimestamp(),
            "serie" to serie,
            "fundo" to "copihue",
            "usuario" to auth.currentUser?.email,
            "dispositivo" to "${Build.MANUFACTURER} ${Build.MODEL}",
        ))
    }

    private fun colorearFormateo(tono: Tono) {
        b.formateoCaja.setCardBackgroundColor(ColorStateList.valueOf(ContextCompat.getColor(this, tono.fondo)))
        b.formateoTitulo.setTextColor(ContextCompat.getColor(this, tono.texto))
        b.formateoDetalle.setTextColor(ContextCompat.getColor(this, tono.texto))
    }

    private fun filaReciente(texto: String): TextView {
        val t = TextView(this).apply {
            this.text = texto
            textSize = 14f
            setTextColor(ContextCompat.getColor(context, R.color.texto))
            setPadding(0, 10, 0, 10)
        }
        b.recientes.addView(t, 0)
        return t
    }

    private fun mostrarLectura(texto: String?, serie: String, error: String?) {
        val caja = b.lecturaCaja
        if (error != null) {
            vibrar(false)
            colorear(caja, Tono.ERROR)
            b.lecturaTitulo.text = "No se pudo leer"
            b.lecturaDetalle.text = error
            return
        }
        val rut = Rut.desdeTexto(texto)
        if (rut == null) {
            vibrar(false)
            colorear(caja, Tono.ERROR)
            b.lecturaTitulo.text = if (texto == null) "Pulsera vacía" else "Sin RUT legible"
            b.lecturaDetalle.text = "Contenido: ${texto ?: "nada"}\nSerie: $serie"
            return
        }
        vibrar(true)
        val persona = directorio?.buscar(rut)
        colorear(caja, if (persona != null) Tono.OK else Tono.LISTO)
        b.lecturaTitulo.text = rut.conPuntos + if (rut.valido) "" else "  (dígito verificador incorrecto)"
        val base = buildString {
            append(persona?.let { "Cosechas: ${it.nombre}" + it.contratistas.joinToString(", ", " · ").takeIf { _ -> it.contratistas.isNotEmpty() }.orEmpty() }
                ?: "No aparece en los registros de cosecha de Copihue.")
            append("\nContenido: $texto\nSerie: $serie")
        }
        b.lecturaDetalle.text = base
        lifecycleScope.launch {
            val previo = try { ultimoEnrolamiento(rut) } catch (e: Exception) { null }
            if (b.lecturaTitulo.text.startsWith(rut.conPuntos)) {
                b.lecturaDetalle.text = base + "\n" + (previo?.let { "Enrolamiento: $it" } ?: "Sin enrolamiento registrado en la app.")
            }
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
        colorear(b.estadoCaja, tono)
        b.estado.text = titulo
        b.estadoDetalle.text = detalle
        b.estado.setTextColor(ContextCompat.getColor(this, tono.texto))
        b.estadoDetalle.setTextColor(ContextCompat.getColor(this, tono.texto))
    }

    private fun colorear(caja: com.google.android.material.card.MaterialCardView, tono: Tono) {
        caja.setCardBackgroundColor(ColorStateList.valueOf(ContextCompat.getColor(this, tono.fondo)))
        if (caja == b.lecturaCaja) {
            b.lecturaTitulo.setTextColor(ContextCompat.getColor(this, tono.texto))
            b.lecturaDetalle.setTextColor(ContextCompat.getColor(this, tono.texto))
        }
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
        const val COLECCION = "enrolamientos"
        const val COLECCION_FORMATEOS = "formateos"
    }
}
