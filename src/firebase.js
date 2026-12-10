// Configuración e inicialización de Firebase
import { initializeApp } from "firebase/app";

const firebaseConfig = {
  apiKey: "AIzaSyAkXj1FUrr2KYv5ZmnOQrDpxOXeVVWt238",
  authDomain: "consultas-cerezas.firebaseapp.com",
  projectId: "consultas-cerezas",
  storageBucket: "consultas-cerezas.firebasestorage.app",
  messagingSenderId: "326094503256",
  appId: "1:326094503256:web:c1f5839ef94c8fe4f3392d",
};

export const app = initializeApp(firebaseConfig);
