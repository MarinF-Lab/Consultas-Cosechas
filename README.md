# Consultas Cerezos

App web para cargar los archivos diarios de producción del SGA y calcular el **pago por trabajador**.

## Dashboard
Pestaña inicial con gráficos animados (ECharts, cargado bajo demanda): indicadores con comparación
contra el periodo anterior, totes por día y variedad, reparto por variedad, contratistas, top 15
trabajadores, mapa de calor día × hora, ritmo por hora y calendario de la temporada.
Clic en la dona o en un contratista para filtrar. Lee solo `cargas/{fecha}.stats` (liviano).

## Regla de pago
- Cada variedad (Kordia, Lapins, Regina…) tiene tres tarifas por tote: **normal**, **horario** (desde una hora configurable) y **domingo/feriado**.
- Prioridad: domingo/feriado (todo el día) → horario → normal. Una tarifa especial vacía usa la normal.
- Pago del día = Σ totes × tarifa aplicable.
- Si la fecha tiene **piso**, cada trabajador recibe como mínimo ese monto ese día (todos los cuarteles).
- En un rango de fechas el piso se evalúa día a día y luego se suma.

## Datos (Firestore)
- `config/general`: variedades (tarifas, cuarteles), hora de tarifa horario, feriados y pisos por fecha.
- `dias/{AAAA-MM-DD}`: resumen del día por contratista/trabajador/variedad.
- `dias/{fecha}/lotes/{000}`: detalle completo en bloques de 500 filas.
- `cargas/{AAAA-MM-DD}`: metadatos livianos y `stats` (contratista × variedad × hora, totes por trabajador) para el dashboard.

Al cargar, los registros se **combinan por número de registro**: nuevos se agregan, repetidos se actualizan
(nunca se duplica). Se pueden eliminar días seleccionados, un rango o todo; la configuración no se borra.

## Desarrollo
```bash
npm install
npm run dev      # servidor local
npm run build    # genera dist/
firebase deploy  # hosting + reglas de Firestore + auth
```

Publicada en: https://consultas-cerezas.web.app

## Acceso
Un único usuario (`ALAMOCAF`). Internamente se usa la cuenta `alamocaf@consultas-cerezas.app`
con la clave `cerezas-<contraseña>` (Firebase exige mínimo 6 caracteres).
