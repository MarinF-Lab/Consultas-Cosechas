package cl.elalamo.pesaje

/**
 * Productos que registra la app. Los prefijos de colección son los mismos que usa la web
 * (Consultas Cosechas): cerezas sin prefijo, arándanos "arandanos_".
 *
 * Manzanas y uvas están en BORRADOR: la web todavía no las procesa.
 */
enum class Producto(
    val id: String,
    val nombre: String,
    val prefijo: String,
    val proyecto: String,         // inicio del "Proyecto" del SGA: "Cerezo Kordia"
    val unidad: String,           // lo que se cuenta: Bandejas, Totes, Bins
    val usaBalanza: Boolean,      // registra el peso de la balanza
    val cuadrilla: Boolean,       // varias pulseras; la cantidad se reparte en partes iguales
    val borrador: Boolean,
    val color: Int,
    val formatos: List<String>,   // formatos predefinidos; el número final son los kg por unidad ("Bins 370")
) {
    ARANDANOS("arandanos", "Arándanos", "arandanos_", "Arandanos", "Bandejas", true, false, false,
        R.color.arandanos, listOf("1 - Bandeja Arandano", "7 - Bandeja Exportacion")),
    CEREZAS("cerezas", "Cerezas", "", "Cerezo", "Totes", false, false, false,
        R.color.cerezas, listOf("4 - Bandeja Cereza")),
    MANZANAS("manzanas", "Manzanas", "manzanas_", "Manzanos", "Bins", false, true, true,
        R.color.manzanas, listOf("BINS JUGO 370")),
    UVAS("uvas", "Uvas", "uvas_", "Vid", "Bins", false, true, true,
        R.color.uvas, listOf("Bins 370"));

    val titulo get() = if (borrador) "$nombre (borrador)" else nombre

    companion object {
        fun de(id: String?) = entries.firstOrNull { it.id == id } ?: ARANDANOS
    }
}

enum class Fundo(val id: String, val nombre: String, val prefijo: String) {
    COPIHUE("copihue", "Copihue", ""),
    PAPELUCHO("papelucho", "Papelucho", "papelucho_");

    companion object {
        fun de(id: String?) = entries.firstOrNull { it.id == id } ?: COPIHUE
    }
}

/** Nombre de la colección de Firestore, igual que col() de la web. */
fun coleccion(nombre: String, producto: Producto, fundo: Fundo) = "${fundo.prefijo}${producto.prefijo}$nombre"
