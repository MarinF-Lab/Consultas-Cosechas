# Consultas Cosechas

App web para cargar los archivos diarios de producción del SGA y calcular el **pago por trabajador**
de **cerezas** y **arándanos** (y borradores de **manzanas** y **uvas**) de los fundos **Copihue** y **Papelucho** (El Álamo).

Publicada en: **https://consultas-cosechas.web.app**

- `/` — inicio de sesión y acceso a cada fundo y cultivo (último día cargado y total de la temporada).
- `/{fundo}/cerezas` — app de cerezas (pago por **tote**). `fundo` = `copihue` o `papelucho`.
- `/{fundo}/arandanos` — app de arándanos (pago por **kilo**; muestra también bandejas).
- `/copihue/manzanas` y `/copihue/uvas` — **borrador**, solo Copihue: pago por **bin** según variedad.
  El SGA trae una fila por trabajador con su parte del bin (Peso Neto = parte × 370 kg); la parte se
  calcula como Peso Neto ÷ 370 ajustada a una fracción exacta (`parteDeBin`), así 1/3 de bin a $10.000
  paga $3.333,33. La ficha muestra la cuadrilla (columna C#). Trabajadores aún no incluye estos cultivos.
- `/{fundo}/trabajadores` — todos los trabajadores registrados en el fundo (cerezas y arándanos); Copihue y Papelucho, cada uno con sus propias correcciones y pulseras:
  RUT, nombre, contratistas, cultivo y ficha detallada por contratista y día, con entregas y Excel.
  Los valores en pesos van ocultos por defecto. En Chrome para Android aparece **Escanear pulsera**:
  lee el RUT escrito en la pulsera NFC y abre la ficha, o avisa si ese RUT no está registrado.
  Incluye a los mal ingresados en la planilla (sin nombre, sin RUT o sin contratista), con la columna
  **Revisar** y el filtro Estado. Desde la fecha en que se graba su pulsera, el contratista de un
  trabajador es el elegido en la app (se muestra también el de la planilla); los días anteriores
  quedan con el de la planilla. Esto aplica en Trabajadores y en Pago (el Dashboard usa la planilla).
  **Editar datos** (en la ficha) corrige RUT, nombre o contratista para todos los días o un rango; la
  planilla no se toca: la corrección se guarda aparte, se muestra en la ficha y se puede **deshacer**.
  Prioridad: planilla < pulsera < corrección manual. La ficha de Pago (Copihue) tiene el mismo botón,
  que lleva a Trabajadores con el formulario abierto. Los indicadores de arriba sirven de filtro rápido
  (clic para filtrar, otro clic para quitar), también en Registros de ingreso.
  Muestra qué trabajadores tienen pulsera, y la pestaña **Registros de ingreso** lista cada grabación hecha
  con la app Enrolamiento (fecha, hora, contratista, nombre grabado), con resumen por día y Excel.
  **Menús de acciones** (clic derecho, o mantener presionado en el celular; el clic normal abre la ficha): en Trabajadores, Ver ficha · Editar datos ·
  **Eliminar trabajador**; en Registros de ingreso, Editar o **Eliminar grabación** de pulsera (no se puede
  deshacer); en la pestaña **Contratistas** (resumen por contratista), Ver trabajadores · **Renombrar** ·
  **Eliminar**. Eliminar y renombrar no tocan la planilla: se guardan como correcciones (todos los días o un
  rango) que se aplican en Trabajadores y Pago, y se deshacen en la pestaña **Historial**.

## App Enrolamiento (Android)
Código en `enrolamiento/` (Kotlin). Graba el RUT (`12345678-5`) en las pulseras NFC: se fija el contratista (empleador),
se escribe el RUT (el nombre se sugiere desde las cosechas y se puede corregir) y al acercar la pulsera se
graba, se verifica y se guarda en la colección `enrolamientos` de Firestore. También lee pulseras.
El APK compilado está en `enrolamiento/apk/enrolamiento.apk` (el plan gratuito de Firebase Hosting no permite
archivos APK); la página de Trabajadores lo enlaza desde GitHub.

```bash
cd enrolamiento && ./gradlew assembleRelease   # requiere Android SDK (local.properties) y firma.properties
```
La firma (`enrolamiento.jks` + `firma.properties`) no se sube al repositorio: sin la misma firma, una
versión nueva no se instala encima de la anterior (hay que desinstalar primero).
- Las direcciones antiguas `/cerezas` y `/arandanos`, y los sitios `consultas-cerezas.web.app` y
  `consultas-arandanos.web.app`, llevan a Copihue.
- Al cargar, se rechaza un archivo de otro fundo (según `F-…` en el nombre) o de otro cultivo
  (según el nombre o la columna Proyecto).

Las dos apps comparten el mismo código (`app.html` + `src/`); el cultivo se toma de la ruta
(en desarrollo también sirve `?fundo=papelucho&cultivo=arandanos`). Sus parámetros están en `src/cultivo.js`.

## Importación desde la app Pesaje

La app Pesaje sube un documento por lote a `pesajes_lotes` (fundo, producto, fecha, dispositivo y `filas` con las claves compactas del detalle más `l` letra, `t` tara y `g` grupo de cuadrilla).

- **En vivo:** mientras `/{fundo}/{cultivo}` está abierta, la web escucha `pesajes_lotes` (onSnapshot) e importa sola, en segundos, los lotes de ese fundo y cultivo que aún no importó (o que el celular volvió a subir); también al abrirla. Muestra "hh:mm: se importaron N registros de Pesaje" y refresca Dashboard, Pago y Cargar archivo. La app Pesaje envía al tocar Enviar, al abrirse, al juntar 200 pendientes y cada ~15 min.
- Los registros se combinan por número (`i`) con `guardarDia`, como un archivo del SGA; el archivo queda anotado como `Pesaje {dispositivo}`.
- En **Cargar archivo → App Pesaje** está la lista de lotes con su estado (Pendiente, Cambiado, Importado), el botón **Importar desde Pesaje** y **Reimportar** por lote.
- Lo importado se anota en `config/pesaje` (con prefijo del cultivo): borrar un día no vuelve a importar sus lotes solo; para eso está Reimportar.
- La ficha muestra Cuadrilla y Tara en las entregas que vienen de Pesaje. El cálculo de pago no cambia.
- Los números de registro de Pesaje (`dispositivo-n`) no coinciden con los del SGA: si se cargan ambos para el mismo día, se suman. Cada registro guarda su origen (`o: 'pesaje'`; sin marca = SGA) y cada día sus totales por origen (`origenes`).

Cada lote importado tiene **Eliminar**: quita del día solo los registros que entraron desde Pesaje con ese
lote (lo del SGA no se toca), queda en el historial de Revisar (se puede deshacer) y el lote pasa a
**Eliminado**: no se vuelve a importar solo aunque el celular lo reenvíe; se trae de nuevo con **Reimportar**.

### Revisar días con SGA y Pesaje

- En **Días cargados** la columna Origen indica SGA, Pesaje o **SGA + Pesaje** (fila en amarillo, con registros y kilos de cada uno). Pago y Dashboard avisan si el rango incluye días con ambas fuentes.
- **Revisar** abre la comparación por trabajador (registros, cantidad y kilos de cada fuente y la diferencia; primero los que no cuadran). Al desplegar un trabajador se puede corregir cantidad y kilos de cada registro o quitarlo, y luego **Guardar cambios**.
- **Dejar solo SGA** / **Dejar solo Pesaje** quita los registros de la otra fuente ese día.
- Cada cambio se anota en `revisiones/{id}` (con las versiones previas en `filas/{000}`) y se puede **Deshacer** desde el historial del día.
- Reimportar un lote ya importado pide confirmación, porque devolvería registros quitados.

## Dashboard
Indicadores con comparación contra el periodo anterior, cosecha por día y variedad, reparto por
variedad, contratistas, top 15 trabajadores, ritmo por hora y calendario. Clic en la dona, en un
contratista o en un día para filtrar. Lee solo los `stats` livianos de cada día.
Diseño en grilla libre de 48 columnas (`src/distribucion.js`). **Editar distribución**: arrastrar cada
tarjeta (⠿) a un espacio libre o sobre otra para intercambiarlas, cambiar tamaño con la esquina o con los
botones Ancho / Alto / Mover, **Restablecer** y **Copiar distribución** (JSON). Se guarda en el navegador por
fundo y cultivo. En celular se muestra en una columna.

La tarjeta de ritmo muestra, con un solo día, la cosecha por hora; con varios días pasa a **Cosechadores por
día** (cosechadores distintos de cada día, con su promedio y lo cosechado por cosechador en el tooltip),
siguiendo los filtros de contratista y variedad.

La tarjeta **Variedades por cuartel** es una tabla ordenable (cuartel, cada variedad, total) con % del cuartel
y del total, y sigue los filtros generales. Usa `stats.cuar` de cada día en `cargas`; los días cargados
antes se completan automáticamente la primera vez que se abre el dashboard.

## Exportar pagos
**Exportar .xlsx** (en Pago) abre una ventana para elegir libremente qué va en el archivo: columnas de
trabajador (contratista, nombre, RUT, fecha), cantidades (por variedad, totales, normal/horario/festivo, días),
valores en $ y, además, fila de totales, resumen arriba y hoja de tarifas. Atajos **Todo**, **Sin valores**
(todo menos los $ y las tarifas) y **Solo nombres**. Recuerda la última elección por fundo y cultivo.

## Diseño (CSS moderno)
Mejoras progresivas en `src/style.css` (sin soporte, la página se ve como antes): listas desplegables
personalizadas (`appearance: base-select`), paneles que se despliegan animando hasta `height: auto`
(`interpolate-size`), ventanas, menús y avisos con entrada animada (`@starting-style`), campos que crecen
con su contenido (`field-sizing: content`) y sombra en la barra y en la cabecera de la ficha solo cuando
quedan fijas arriba (`scroll-state(stuck: top)`).

## Regla de pago
- Cada variedad tiene tres tarifas (por tote o por kilo): **normal**, **horario** (desde una hora
  configurable) y **domingo/feriado**. Botón para copiar la tarifa de la primera fila a todas.
- Prioridad: domingo/feriado (todo el día) → horario → normal. Una tarifa especial vacía usa la normal.
- **Cambios de tarifa con fecha**: la tabla de variedades es la tarifa inicial; cada cambio
  (desde una fecha, para una variedad o "Todas") rige desde ese día en adelante. Un campo vacío en
  un cambio mantiene el valor anterior. Cada día se paga con la tarifa vigente ese día, y la tabla
  de pago avisa cuando el rango consultado incluye un cambio de precio.
- Pago del día = Σ unidades × tarifa aplicable (kilos con 2 decimales en arándanos).
- Si la fecha tiene **piso**, cada trabajador recibe como mínimo ese monto ese día.
- En un rango de fechas el piso se evalúa día a día y luego se suma.
- `/general` — **Resumen general** (ambos fundos, solo lectura y **sin pagos ni valores**): el mismo
  Dashboard con los datos de Copihue y Papelucho juntos. Filtros de **Cultivo** (cambia la dirección:
  `/general?cultivo=arandanos`) y **Fundo** (Ambos, Copihue o Papelucho; se recuerda). Con ambos fundos, los
  cuarteles llevan el nombre del fundo delante. Clic en un trabajador del Top 15 abre su ficha general.
- `/general/trabajadores` — lista unificada de los trabajadores de ambos fundos (por RUT), con columna y
  filtro **Fundo** e indicadores En Copihue / En Papelucho / En ambos fundos. La ficha muestra sus días y
  entregas en los dos fundos. Aplica las correcciones y pulseras de cada fundo, pero no permite editar,
  eliminar ni ver valores (sin menús, sin Registros de ingreso ni Historial).

Celular: campos y selectores sin ancho mínimo y pestañas en una fila deslizable, para que la página no
se corra de lado.

## Datos (Firestore)
Copihue: cerezas usa `config`, `dias`, `cargas`; arándanos usa las mismas colecciones con prefijo `arandanos_`.
Papelucho: las mismas colecciones con el prefijo `papelucho_` delante (`papelucho_dias`,
`papelucho_arandanos_dias`, …). Cada fundo tiene sus propios datos, tarifas, feriados y pisos.
- `config/general`: variedades (tarifas, cuarteles), hora de tarifa horario, feriados y pisos por fecha.
- `dias/{AAAA-MM-DD}`: resumen del día por contratista/trabajador/variedad.
- `dias/{fecha}/lotes/{000}`: detalle completo en bloques de 500 filas.
- `cargas/{AAAA-MM-DD}`: metadatos livianos y `stats` para el dashboard.
- `enrolamientos`: grabaciones de pulseras de la app Enrolamiento. Papelucho: `papelucho_enrolamientos` y `papelucho_correcciones`
  (la app Enrolamiento graba por ahora solo en `enrolamientos`, Copihue).
- `correcciones`: correcciones manuales {claveOrigen, cambios {rut, nombre, contratista}, desde, hasta,
  nota, usuario, creado}; se aplican al leer los días (`src/ajustes.js`).

Al cargar, los registros se **combinan por número de registro**: nuevos se agregan, repetidos se
actualizan (nunca se duplica). Se pueden eliminar días seleccionados, un rango o todo; la
configuración no se borra.

## Desarrollo
```bash
npm install
npm run dev      # http://localhost:5173/ (inicio), /copihue/cerezas, /papelucho/arandanos, …
npm run build    # genera dist/
firebase deploy  # hosting (3 sitios) + reglas de Firestore + auth
```

## Acceso
Un único usuario (`ALAMOCAF`) para ambos cultivos. Internamente se usa la cuenta
`alamocaf@consultas-cerezas.app` con la clave `cerezas-<contraseña>` (Firebase exige mínimo 6 caracteres).
