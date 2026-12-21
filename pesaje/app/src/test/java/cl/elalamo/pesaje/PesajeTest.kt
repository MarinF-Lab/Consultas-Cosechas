package cl.elalamo.pesaje

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class LectorPesoTest {
    @Test fun formatoStGs() {
        assertEquals(Lectura(12.34, true), LectorPeso.interpretar("ST,GS,+  12.34kg"))
        assertEquals(Lectura(-0.05, false), LectorPeso.interpretar("US,NT,-0.05kg"))
        assertNull(LectorPeso.interpretar("OL,GS,+  ----kg"))
    }

    @Test fun formatoInvertido() {
        assertEquals(12.34, LectorPeso.interpretar("=43.2100")!!.kg, 1e-9)
    }

    @Test fun numeroSuelto() {
        assertEquals(Lectura(8.5, null), LectorPeso.interpretar(" +0008.50 kg"))
        assertEquals(0.75, LectorPeso.interpretar("750 g")!!.kg, 1e-9)
    }

    @Test fun tramas() {
        val t = Tramas()
        assertEquals(listOf("ST,GS,+1.00kg"), t.agregar("ST,GS,+1.00kg\r\nST,GS"))
        assertEquals(listOf("ST,GS,+2.00kg"), t.agregar(",+2.00kg\r\n"))
        assertEquals(listOf("=00.0100", "=00.0200"), Tramas().agregar("=00.0100=00.0200"))
    }

    @Test fun estabilizadorSinIndicacion() {
        val e = Estabilizador(tolerancia = 0.02, msEstable = 700)
        e.agregar(Lectura(5.0, null), 0); assertFalse(e.estable)
        e.agregar(Lectura(5.01, null), 500); assertFalse(e.estable)
        e.agregar(Lectura(5.0, null), 800); assertTrue(e.estable)
        e.agregar(Lectura(6.0, null), 900); assertFalse(e.estable)
    }
}

class CapturaTest {
    private val rut = Rut("12345678", '5')

    @Test fun registraConPesoEstable() {
        val c = Captura(minimo = 0.3)
        c.alPesar(10.0, true, 0)
        assertEquals(Captura.Resultado.Registrar(rut, 10.0), c.alMarcar(rut, 0))
    }

    @Test fun esperaEstabilidadYNoRepiteCaja() {
        val c = Captura(minimo = 0.3, esperaMs = 10_000)
        c.alPesar(10.0, false, 0)
        assertTrue(c.alMarcar(rut, 0) is Captura.Resultado.Esperando)
        assertEquals(Captura.Resultado.Registrar(rut, 10.1), c.alPesar(10.1, true, 1000))
        // La misma caja sigue en la balanza: no se registra otra vez.
        assertTrue(c.alMarcar(rut, 2000) is Captura.Resultado.Esperando)
        c.alPesar(0.0, true, 3000)
        assertEquals(Captura.Resultado.Registrar(rut, 9.0), c.alPesar(9.0, true, 4000))
    }

    @Test fun esperaVence() {
        val c = Captura(minimo = 0.3, esperaMs = 10_000)
        c.alPesar(0.0, true, 0)
        c.alMarcar(rut, 0)
        assertTrue(c.vencida(11_000))
        assertEquals(Captura.Resultado.Nada, c.alPesar(5.0, true, 12_000))
    }
}

class FormatoLoteTest {
    private fun r(rut: String, q: Double, w: Double, id: Long) = Registro(
        id = id, fecha = "2026-12-21", hora = "08:00:00", fundo = "copihue", producto = "arandanos",
        proyecto = "Arandanos Legacy", variedad = "Legacy", cuartel = "12", letra = "A", rut = rut,
        cosechero = "JUAN PEREZ", empleador = "CONTRATISTA", digitador = "ANA", digitadorRut = "1-9",
        formato = "Bandeja Arandano", cantidad = q, pesoNeto = w, tara = 0.5, usuario = "u",
    )

    @Test fun loteConClavesDeLaWeb() {
        val lote = Lote("abc_2026-12-21_1", listOf(r("1-9", 2.0, 10.0, 1), r("2-7", 1.0, 5.26, 2)))
        val d = FormatoLote.datos(lote, "abc", "equipo")
        assertEquals(2, d["cantidad"])
        assertEquals(3.0, d["totalCantidad"])
        assertEquals(15.26, d["totalKg"])
        val f = (d["filas"] as List<*>)[0] as Map<*, *>
        assertEquals("abc-1", f["i"])
        assertEquals("Arandanos Legacy", f["p"])
        assertEquals("12A", f["c"])
        assertEquals("A", f["l"])
        assertEquals(2.0, f["q"])
        assertEquals(10.0, f["w"])
        assertEquals("CONTRATISTA", f["e"])
        assertEquals("ANA", f["d"])
    }
}

class CatalogoTest {
    @Test fun separarCuartelYLetra() {
        assertEquals(Sector("12", "A", "Fuji"), Catalogo.separar("12-A", "Fuji"))
        assertEquals(Sector("12", "B", "Fuji"), Catalogo.separar("12 b", "Fuji"))
        assertEquals(Sector("3", "C", "Fuji"), Catalogo.separar("3C", "Fuji"))
        assertEquals(Sector("7", "", "Fuji"), Catalogo.separar("7", "Fuji"))
        assertEquals(Sector("Sector norte", "", "Fuji"), Catalogo.separar("Sector norte", "Fuji"))
        assertEquals(Sector("19", "A", "Tintorera"), Catalogo.separar("19A", "Tintorera"))
    }

    @Test fun kilosDelFormato() {
        assertEquals(370.0, Catalogo.kgFormato("Bins 370")!!, 1e-9)
        assertEquals(370.0, Catalogo.kgFormato("BINS JUGO 370")!!, 1e-9)
        assertEquals(null, Catalogo.kgFormato("4 - Bandeja Cereza"))
    }
}
