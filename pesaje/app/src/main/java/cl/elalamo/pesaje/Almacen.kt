package cl.elalamo.pesaje

import android.content.ContentValues
import android.content.Context
import android.database.Cursor
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import org.json.JSONArray
import org.json.JSONObject

/** Un registro con las mismas columnas que la importación del SGA. */
data class Registro(
    val id: Long = 0,
    val fecha: String,          // yyyy-MM-dd
    val hora: String,           // HH:mm:ss
    val fundo: String,
    val producto: String,
    val proyecto: String,       // "Cerezo Kordia"
    val variedad: String,
    val cuartel: String,
    val letra: String,
    val rut: String,
    val cosechero: String,
    val empleador: String,
    val digitador: String,
    val digitadorRut: String,
    val formato: String,
    val cantidad: Double,       // bandejas, totes o bins (en cuadrilla, la parte de cada uno)
    val pesoNeto: Double,
    val tara: Double = 0.0,
    val balanza: String = "",
    val grupo: String = "",     // registros de una misma cuadrilla
    val usuario: String,
    val lote: String? = null,
    val enviado: Boolean = false,
)

data class Total(val clave: String, val nombre: String, val registros: Int, val cantidad: Double, val kg: Double)

/** Lote listo para enviar: todos sus registros comparten fecha, fundo y producto. */
data class Lote(val id: String, val registros: List<Registro>)

/**
 * Guardado local (SQLite). Cada registro se escribe al instante, con o sin señal;
 * después se envían a Firestore agrupados en lotes.
 */
class Almacen private constructor(ctx: Context) : SQLiteOpenHelper(ctx, "registros.db", null, 1) {

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
            """CREATE TABLE registros(
                id INTEGER PRIMARY KEY AUTOINCREMENT, fecha TEXT NOT NULL, hora TEXT NOT NULL,
                fundo TEXT NOT NULL, producto TEXT NOT NULL, proyecto TEXT NOT NULL, variedad TEXT NOT NULL,
                cuartel TEXT NOT NULL, letra TEXT NOT NULL, rut TEXT NOT NULL, cosechero TEXT NOT NULL,
                empleador TEXT NOT NULL, digitador TEXT NOT NULL, digitadorRut TEXT NOT NULL,
                formato TEXT NOT NULL, cantidad REAL NOT NULL, pesoNeto REAL NOT NULL, tara REAL NOT NULL,
                balanza TEXT NOT NULL, grupo TEXT NOT NULL, usuario TEXT NOT NULL,
                lote TEXT, enviado INTEGER NOT NULL DEFAULT 0)"""
        )
        db.execSQL("CREATE INDEX registros_fecha ON registros(fecha)")
        db.execSQL("CREATE INDEX registros_envio ON registros(enviado, lote)")
    }

    override fun onUpgrade(db: SQLiteDatabase, anterior: Int, nueva: Int) {}

    private fun valores(r: Registro) = ContentValues().apply {
        put("fecha", r.fecha); put("hora", r.hora); put("fundo", r.fundo); put("producto", r.producto)
        put("proyecto", r.proyecto); put("variedad", r.variedad); put("cuartel", r.cuartel); put("letra", r.letra)
        put("rut", r.rut); put("cosechero", r.cosechero); put("empleador", r.empleador)
        put("digitador", r.digitador); put("digitadorRut", r.digitadorRut); put("formato", r.formato)
        put("cantidad", r.cantidad); put("pesoNeto", r.pesoNeto); put("tara", r.tara)
        put("balanza", r.balanza); put("grupo", r.grupo); put("usuario", r.usuario)
    }

    /** Guarda varios registros juntos (una cuadrilla): o se guardan todos o ninguno. */
    fun agregar(registros: List<Registro>) {
        val db = writableDatabase
        db.beginTransaction()
        try {
            for (r in registros) db.insertOrThrow("registros", null, valores(r))
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    fun recientes(limite: Int): List<Registro> = consultar("SELECT * FROM registros ORDER BY id DESC LIMIT $limite")

    fun delDia(fecha: String): List<Registro> = consultar("SELECT * FROM registros WHERE fecha = ? ORDER BY id", fecha)

    /** Totales del día por cosechero (ranking). */
    fun porCosechero(fecha: String, fundo: String, producto: String): List<Total> = totales(
        "SELECT rut, MAX(cosechero), COUNT(*), SUM(cantidad), SUM(pesoNeto) FROM registros " +
            "WHERE fecha = ? AND fundo = ? AND producto = ? GROUP BY rut", fecha, fundo, producto
    )

    /** Totales del día por cuartel y variedad (avance de cosecha). */
    fun porCuartel(fecha: String, fundo: String, producto: String): List<Total> = totales(
        "SELECT cuartel || ' ' || letra, MAX(variedad), COUNT(*), SUM(cantidad), SUM(pesoNeto) FROM registros " +
            "WHERE fecha = ? AND fundo = ? AND producto = ? GROUP BY cuartel, letra ORDER BY cuartel, letra", fecha, fundo, producto
    )

    fun totalDelDia(fecha: String, fundo: String, producto: String, rut: String): Total? = totales(
        "SELECT rut, MAX(cosechero), COUNT(*), SUM(cantidad), SUM(pesoNeto) FROM registros " +
            "WHERE fecha = ? AND fundo = ? AND producto = ? AND rut = ? GROUP BY rut", fecha, fundo, producto, rut
    ).firstOrNull()

    fun enviadosDelDia(fecha: String): Int =
        readableDatabase.rawQuery("SELECT COUNT(*) FROM registros WHERE fecha = ? AND enviado = 1", arrayOf(fecha))
            .use { it.moveToFirst(); it.getInt(0) }

    fun cantidadDelDia(fecha: String): Int =
        readableDatabase.rawQuery("SELECT COUNT(*) FROM registros WHERE fecha = ?", arrayOf(fecha))
            .use { it.moveToFirst(); it.getInt(0) }

    fun pendientes(): Int = readableDatabase.rawQuery("SELECT COUNT(*) FROM registros WHERE enviado = 0", null)
        .use { it.moveToFirst(); it.getInt(0) }

    /**
     * Próximo lote a enviar. Si hay uno asignado que no se confirmó, se repite con el mismo id
     * (así un reintento sobrescribe el documento y no se duplica). Si no, se arma uno nuevo.
     */
    fun siguienteLote(dispositivo: String, maximo: Int): Lote? {
        val db = writableDatabase
        db.beginTransaction()
        try {
            val abierto = db.rawQuery("SELECT lote FROM registros WHERE enviado = 0 AND lote IS NOT NULL LIMIT 1", null)
                .use { if (it.moveToFirst()) it.getString(0) else null }
            val id = abierto ?: run {
                val primero = consultar("SELECT * FROM registros WHERE enviado = 0 AND lote IS NULL ORDER BY id LIMIT 1")
                    .firstOrNull() ?: return null
                val loteId = "${dispositivo}_${primero.fecha}_${primero.id}"
                db.execSQL(
                    """UPDATE registros SET lote = ? WHERE id IN (
                        SELECT id FROM registros WHERE enviado = 0 AND lote IS NULL
                        AND fecha = ? AND fundo = ? AND producto = ?
                        ORDER BY id LIMIT $maximo)""",
                    arrayOf(loteId, primero.fecha, primero.fundo, primero.producto)
                )
                loteId
            }
            db.setTransactionSuccessful()
            return Lote(id, consultar("SELECT * FROM registros WHERE lote = ? ORDER BY id", id))
        } finally {
            db.endTransaction()
        }
    }

    fun marcarEnviado(lote: String) {
        writableDatabase.execSQL("UPDATE registros SET enviado = 1 WHERE lote = ?", arrayOf(lote))
    }

    /** Respaldo de un día en JSON, para compartir si el celular no logra sincronizar. */
    fun exportarJson(fecha: String, dispositivo: String): String {
        val arr = JSONArray()
        for (r in delDia(fecha)) arr.put(JSONObject(FormatoLote.fila(r, dispositivo)).apply {
            put("fecha", r.fecha); put("fundo", r.fundo); put("producto", r.producto)
            put("lote", r.lote ?: JSONObject.NULL); put("enviado", r.enviado)
        })
        return JSONObject().put("fecha", fecha).put("registros", arr).toString(1)
    }

    private fun totales(sql: String, vararg args: String): List<Total> =
        readableDatabase.rawQuery(sql, args).use { c ->
            buildList {
                while (c.moveToNext()) add(Total(c.getString(0), c.getString(1), c.getInt(2), c.getDouble(3), c.getDouble(4)))
            }
        }

    private fun consultar(sql: String, vararg args: String): List<Registro> =
        readableDatabase.rawQuery(sql, args).use { c -> buildList { while (c.moveToNext()) add(leer(c)) } }

    private fun leer(c: Cursor): Registro {
        fun s(n: String) = c.getString(c.getColumnIndexOrThrow(n))
        fun d(n: String) = c.getDouble(c.getColumnIndexOrThrow(n))
        return Registro(
            id = c.getLong(c.getColumnIndexOrThrow("id")), fecha = s("fecha"), hora = s("hora"),
            fundo = s("fundo"), producto = s("producto"), proyecto = s("proyecto"), variedad = s("variedad"),
            cuartel = s("cuartel"), letra = s("letra"), rut = s("rut"), cosechero = s("cosechero"),
            empleador = s("empleador"), digitador = s("digitador"), digitadorRut = s("digitadorRut"),
            formato = s("formato"), cantidad = d("cantidad"), pesoNeto = d("pesoNeto"), tara = d("tara"),
            balanza = s("balanza"), grupo = s("grupo"), usuario = s("usuario"), lote = s("lote"),
            enviado = c.getInt(c.getColumnIndexOrThrow("enviado")) == 1,
        )
    }

    companion object {
        @Volatile private var instancia: Almacen? = null
        fun de(ctx: Context): Almacen =
            instancia ?: synchronized(this) { instancia ?: Almacen(ctx.applicationContext).also { instancia = it } }
    }
}
