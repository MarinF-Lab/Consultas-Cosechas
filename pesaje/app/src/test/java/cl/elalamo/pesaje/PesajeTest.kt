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
    @Test fun loteCompacto() {
        fun p(rut: String, kg: Double, hora: String) = Pesaje(
            rut = rut, nombre = "JUAN|PEREZ", kg = kg, tara = 0.5, fecha = "2026-12-21", hora = hora,
            balanza = "17", fundo = "copihue", cultivo = "cerezas", usuario = "u"
        )
        val lote = Lote("abc_2026-12-21_1", listOf(p("1-9", 10.0, "08:00:00"), p("1-9", 5.26, "08:01:00"), p("2-7", 3.0, "08:02:00")))
        val d = FormatoLote.datos(lote, "abc", "equipo")
        assertEquals(3, d["cantidad"])
        assertEquals(18.26, d["totalKg"])
        assertEquals("08:00:00", d["desde"])
        assertEquals("08:02:00", d["hasta"])
        assertEquals("08:00:00|1-9|10.00|0.50|JUAN PEREZ", (d["filas"] as List<*>)[0])
        val r = (d["resumen"] as Map<*, *>)["1-9"] as Map<*, *>
        assertEquals(2, r["c"])
        assertEquals(15.26, r["kg"])
    }
}
