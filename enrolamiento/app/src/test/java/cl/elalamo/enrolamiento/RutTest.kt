package cl.elalamo.enrolamiento

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class RutTest {
    @Test fun digitoVerificador() {
        assertEquals('5', Rut.calcularDv("12345678"))
        assertEquals('0', Rut.calcularDv("44515032"))
        assertEquals('K', Rut.calcularDv("10000013"))
    }

    @Test fun entradaDelTeclado() {
        assertEquals(Rut("12345678", '5'), Rut.desdeEntrada("12.345.678-5"))
        assertEquals(Rut("12345678", '5'), Rut.desdeEntrada("123456785"))
        assertEquals(Rut("10000013", 'K'), Rut.desdeEntrada("10000013k"))
        assertNull(Rut.desdeEntrada("1234"))
        assertTrue(Rut.desdeEntrada("44515032-0")!!.valido)
        assertFalse(Rut.desdeEntrada("44515032-1")!!.valido)
    }

    @Test fun textoDePulsera() {
        assertEquals(Rut("12345678", '5'), Rut.desdeTexto("12345678-5"))
        assertEquals(Rut("12345678", '5'), Rut.desdeTexto("RUT: 12.345.678-5"))
        assertEquals(Rut("12345678", '5'), Rut.desdeTexto("123456785"))
        assertNull(Rut.desdeTexto("hola"))
        assertNull(Rut.desdeTexto(null))
    }

    @Test fun formatos() {
        val r = Rut("12345678", '5')
        assertEquals("12345678-5", r.texto)
        assertEquals("12.345.678-5", r.conPuntos)
        assertEquals("7.654.321-6", Rut("7654321", '6').conPuntos)
    }
}
