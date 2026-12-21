package cl.elalamo.pesaje

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import org.json.JSONArray
import org.json.JSONObject

data class Pesaje(
    val id: Long = 0,
    val rut: String,
    val nombre: String,
    val kg: Double,
    val tara: Double,
    val fecha: String,          // yyyy-MM-dd
    val hora: String,           // HH:mm:ss
    val balanza: String,
    val fundo: String,
    val cultivo: String,
    val usuario: String,
    val lote: String? = null,
    val enviado: Boolean = false,
)

data class Total(val rut: String, val nombre: String, val cantidad: Int, val kg: Double)

/** Lote listo para enviar: todos sus pesajes comparten fecha, balanza, fundo y cultivo. */
data class Lote(val id: String, val pesajes: List<Pesaje>)

/**
 * Guardado local de los pesajes (SQLite). Cada pesaje se escribe al instante, con o sin señal;
 * después se envían a Firestore agrupados en lotes.
 */
class Almacen private constructor(ctx: Context) : SQLiteOpenHelper(ctx, "pesajes.db", null, 1) {

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
            """CREATE TABLE pesajes(
                id INTEGER PRIMARY KEY AUTOINCREMENT, rut TEXT NOT NULL, nombre TEXT NOT NULL,
                kg REAL NOT NULL, tara REAL NOT NULL, fecha TEXT NOT NULL, hora TEXT NOT NULL,
                balanza TEXT NOT NULL, fundo TEXT NOT NULL, cultivo TEXT NOT NULL, usuario TEXT NOT NULL,
                lote TEXT, enviado INTEGER NOT NULL DEFAULT 0)"""
        )
        db.execSQL("CREATE INDEX pesajes_fecha ON pesajes(fecha)")
        db.execSQL("CREATE INDEX pesajes_envio ON pesajes(enviado, lote)")
    }

    override fun onUpgrade(db: SQLiteDatabase, anterior: Int, nueva: Int) {}

    fun agregar(p: Pesaje): Long = writableDatabase.insertOrThrow("pesajes", null, ContentValues().apply {
        put("rut", p.rut); put("nombre", p.nombre); put("kg", p.kg); put("tara", p.tara)
        put("fecha", p.fecha); put("hora", p.hora); put("balanza", p.balanza)
        put("fundo", p.fundo); put("cultivo", p.cultivo); put("usuario", p.usuario)
    })

    fun recientes(limite: Int): List<Pesaje> =
        consultar("SELECT * FROM pesajes ORDER BY id DESC LIMIT $limite")

    fun delDia(fecha: String): List<Pesaje> =
        consultar("SELECT * FROM pesajes WHERE fecha = ? ORDER BY id", fecha)

    fun totalesDelDia(fecha: String): List<Total> =
        readableDatabase.rawQuery(
            "SELECT rut, MAX(nombre), COUNT(*), SUM(kg) FROM pesajes WHERE fecha = ? GROUP BY rut ORDER BY SUM(kg) DESC",
            arrayOf(fecha)
        ).use { c ->
            buildList { while (c.moveToNext()) add(Total(c.getString(0), c.getString(1), c.getInt(2), c.getDouble(3))) }
        }

    fun pendientes(): Int = readableDatabase.rawQuery("SELECT COUNT(*) FROM pesajes WHERE enviado = 0", null)
        .use { it.moveToFirst(); it.getInt(0) }

    /**
     * Próximo lote a enviar. Si hay uno asignado que no se confirmó, se repite con el mismo id
     * (así un reintento sobrescribe el documento y no se duplica). Si no, se arma uno nuevo.
     */
    fun siguienteLote(dispositivo: String, maximo: Int): Lote? {
        val db = writableDatabase
        db.beginTransaction()
        try {
            val abierto = db.rawQuery("SELECT lote FROM pesajes WHERE enviado = 0 AND lote IS NOT NULL LIMIT 1", null)
                .use { if (it.moveToFirst()) it.getString(0) else null }
            val id = abierto ?: run {
                val primero = consultar("SELECT * FROM pesajes WHERE enviado = 0 AND lote IS NULL ORDER BY id LIMIT 1")
                    .firstOrNull() ?: return null
                val loteId = "${dispositivo}_${primero.fecha}_${primero.id}"
                db.execSQL(
                    """UPDATE pesajes SET lote = ? WHERE id IN (
                        SELECT id FROM pesajes WHERE enviado = 0 AND lote IS NULL
                        AND fecha = ? AND balanza = ? AND fundo = ? AND cultivo = ?
                        ORDER BY id LIMIT $maximo)""",
                    arrayOf(loteId, primero.fecha, primero.balanza, primero.fundo, primero.cultivo)
                )
                loteId
            }
            db.setTransactionSuccessful()
            return Lote(id, consultar("SELECT * FROM pesajes WHERE lote = ? ORDER BY id", id))
        } finally {
            db.endTransaction()
        }
    }

    fun marcarEnviado(lote: String) {
        writableDatabase.execSQL("UPDATE pesajes SET enviado = 1 WHERE lote = ?", arrayOf(lote))
    }

    /** Respaldo de un día en JSON, para compartir si el celular no logra sincronizar. */
    fun exportarJson(fecha: String): String {
        val arr = JSONArray()
        for (p in delDia(fecha)) arr.put(JSONObject().apply {
            put("rut", p.rut); put("nombre", p.nombre); put("kg", p.kg); put("tara", p.tara)
            put("fecha", p.fecha); put("hora", p.hora); put("balanza", p.balanza)
            put("fundo", p.fundo); put("cultivo", p.cultivo); put("usuario", p.usuario)
            put("lote", p.lote ?: JSONObject.NULL); put("enviado", p.enviado)
        })
        return JSONObject().put("fecha", fecha).put("pesajes", arr).toString(1)
    }

    private fun consultar(sql: String, vararg args: String): List<Pesaje> =
        readableDatabase.rawQuery(sql, args).use { c ->
            buildList {
                while (c.moveToNext()) add(
                    Pesaje(
                        id = c.getLong(c.getColumnIndexOrThrow("id")),
                        rut = c.getString(c.getColumnIndexOrThrow("rut")),
                        nombre = c.getString(c.getColumnIndexOrThrow("nombre")),
                        kg = c.getDouble(c.getColumnIndexOrThrow("kg")),
                        tara = c.getDouble(c.getColumnIndexOrThrow("tara")),
                        fecha = c.getString(c.getColumnIndexOrThrow("fecha")),
                        hora = c.getString(c.getColumnIndexOrThrow("hora")),
                        balanza = c.getString(c.getColumnIndexOrThrow("balanza")),
                        fundo = c.getString(c.getColumnIndexOrThrow("fundo")),
                        cultivo = c.getString(c.getColumnIndexOrThrow("cultivo")),
                        usuario = c.getString(c.getColumnIndexOrThrow("usuario")),
                        lote = c.getString(c.getColumnIndexOrThrow("lote")),
                        enviado = c.getInt(c.getColumnIndexOrThrow("enviado")) == 1,
                    )
                )
            }
        }

    companion object {
        @Volatile private var instancia: Almacen? = null
        fun de(ctx: Context): Almacen =
            instancia ?: synchronized(this) { instancia ?: Almacen(ctx.applicationContext).also { instancia = it } }
    }
}
