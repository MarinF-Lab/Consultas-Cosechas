// Login con un único usuario. Firebase Auth exige correo y contraseña de
// al menos 6 caracteres, así que el usuario se traduce a un correo interno
// y la clave se completa con un prefijo fijo.
import { signInWithEmailAndPassword, signOut, onAuthStateChanged } from 'firebase/auth';
import { auth } from './firebase.js';

const DOMINIO = 'consultas-cerezas.app';
const PREFIJO_CLAVE = 'cerezas-';

export const correoDeUsuario = (usuario) => `${usuario.trim().toLowerCase()}@${DOMINIO}`;
export const claveInterna = (clave) => `${PREFIJO_CLAVE}${clave}`;

export function iniciarSesion(usuario, clave) {
  return signInWithEmailAndPassword(auth, correoDeUsuario(usuario), claveInterna(clave));
}

export const cerrarSesion = () => signOut(auth);
export const alCambiarSesion = (cb) => onAuthStateChanged(auth, cb);
