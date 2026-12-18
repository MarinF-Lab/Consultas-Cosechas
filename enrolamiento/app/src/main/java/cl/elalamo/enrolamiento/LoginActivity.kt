package cl.elalamo.enrolamiento

import android.content.Intent
import android.os.Bundle
import android.view.View
import android.view.inputmethod.EditorInfo
import androidx.appcompat.app.AppCompatActivity
import cl.elalamo.enrolamiento.databinding.ActivityLoginBinding
import com.google.firebase.FirebaseNetworkException
import com.google.firebase.auth.FirebaseAuth

/** Mismo usuario que Consultas Cosechas: el usuario se traduce a un correo interno. */
class LoginActivity : AppCompatActivity() {

    private lateinit var b: ActivityLoginBinding
    private val auth = FirebaseAuth.getInstance()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (auth.currentUser != null) { abrir(); return }
        b = ActivityLoginBinding.inflate(layoutInflater)
        setContentView(b.root)
        b.entrar.setOnClickListener { entrar() }
        b.clave.setOnEditorActionListener { _, accion, _ ->
            if (accion == EditorInfo.IME_ACTION_DONE) { entrar(); true } else false
        }
    }

    private fun entrar() {
        val usuario = b.usuario.text.toString().trim().lowercase()
        val clave = b.clave.text.toString()
        if (usuario.isEmpty() || clave.isEmpty()) { error("Escribe el usuario y la clave."); return }
        b.error.visibility = View.GONE
        b.cargando.visibility = View.VISIBLE
        b.entrar.isEnabled = false
        auth.signInWithEmailAndPassword("$usuario@$DOMINIO", "$PREFIJO_CLAVE$clave")
            .addOnSuccessListener { abrir() }
            .addOnFailureListener { e ->
                b.cargando.visibility = View.GONE
                b.entrar.isEnabled = true
                error(if (e is FirebaseNetworkException) "Sin conexión a internet." else "Usuario o clave incorrectos.")
            }
    }

    private fun error(texto: String) {
        b.error.text = texto
        b.error.visibility = View.VISIBLE
    }

    private fun abrir() {
        startActivity(Intent(this, MainActivity::class.java))
        finish()
    }

    companion object {
        const val DOMINIO = "consultas-cerezas.app"
        const val PREFIJO_CLAVE = "cerezas-"
    }
}
