# Resumen de negocio — ERP logístico de última milla

> Documento de producto, no técnico. Explica qué es el sistema, por qué existe y qué problema resuelve, en lenguaje de negocio.

## 1. Qué es

Es un sistema para administrar una **empresa de reparto urbano de última milla**: el tramo final entre el depósito y la puerta del destinatario. Está diseñado para **Lima Metropolitana y Callao**, donde una empresa de courier mueve muchos pedidos pequeños por día, en moto o camioneta, con decenas de paradas por recorrido.

En términos simples: reemplaza el Excel, el cuaderno y el grupo de WhatsApp por una herramienta donde el operador arma los recorridos, el motorizado ve su ruta en el celular y cada entrega queda registrada con foto, hora y responsable.

## 2. Por qué nace

El reparto urbano informal tiene dolores concretos y repetidos:

- **Se pierde el control.** No se sabe qué pedido salió, en qué vehículo, con qué conductor ni en qué orden.
- **No hay prueba de entrega.** Cuando el destinatario dice "nunca me llegó", la empresa no puede demostrar lo contrario. Aparecen discusiones, reembolsos y pérdida de confianza.
- **El destinatario reclama a ciegas.** "¿Dónde está mi pedido?" y nadie sabe responder con precisión.
- **Las rutas se deciden de memoria.** Paradas desordenadas, viajes de más, combustible y tiempo perdidos.
- **Las incidencias se manejan sin registro.** Destinatario ausente, dirección equivocada, paquete dañado. Sin evidencia no hay aprendizaje ni responsabilidad.

El proyecto nace como una **demo funcional / MVP** para demostrar que esos problemas se pueden resolver con un sistema simple, ordenado y auditable.

## 3. Qué busca satisfacer

Tres necesidades centrales:

1. **Control operativo.** Saber en todo momento qué hay que entregar, quién lo lleva y en qué estado está.
2. **Confianza y respaldo.** Cada entrega con constancia (fotos, receptor, fecha, ubicación) y cada falla registrada con evidencia.
3. **Tranquilidad del destinatario.** Que pueda seguir **solo su pedido** mediante un acceso limitado, sin ver datos de otros.

## 4. Para quién es

- **Dueño o administrador de la empresa de reparto.** Quiere visibilidad, control y métricas del negocio.
- **Operador / despachador.** Crea pedidos, asigna conductor y vehículo, planifica paradas y reasigna cuando algo falla.
- **Motorizado / conductor.** Abre su ruta en el celular, marca entregas, saca fotos y reporta problemas.
- **Destinatario final.** Recibe su pedido y puede consultar el estado con un acceso público restringido.
- **Empresa cliente.** Contrata el servicio de reparto y es dueña de los pedidos que se transportan.

## 5. Qué hace hoy

- Administra **clientes, pedidos, conductores y vehículos**, con aislamiento por organización: cada empresa ve únicamente su propia información.
- Crea **rutas con varias paradas**, y una parada puede contener **varios pedidos**.
- Asigna conductor y vehículo, y permite reasignarlos.
- Permite al conductor **iniciar su ruta, confirmar cada entrega por separado** (aunque comparta parada) y **reportar incidencias con foto**.
- Guarda las **fotos de evidencia en forma privada**: no se exponen como enlaces públicos.
- Mantiene un **historial auditado** de los cambios de estado: quién hizo qué y cuándo.
- Incluye una **simulación de recorrido y posiciones** sobre calles para la demo.
- Ofrece vistas web para el **operador/administrador** y para el **conductor**.

## 6. Qué deja afuera a propósito

El alcance inicial excluye:

- Facturación electrónica SUNAT y contabilidad.
- Inventario avanzado.
- Aplicación móvil nativa.
- Optimización automática y compleja de rutas.
- Rastreadores GPS físicos instalados en vehículos.

No es un ERP contable: es el **corazón operativo del reparto**.

## 7. Reglas de negocio que definen el producto

- Un pedido **no puede estar en dos rutas activas** al mismo tiempo.
- Cada entrega se confirma **individualmente**, no por parada completa.
- Confirmar una entrega **exige al menos una foto válida**, salvo excepción autorizada y auditada.
- Toda **incidencia** marca el intento como fallido y el pedido **vuelve al almacén**. No hay reintentos en la calle: un nuevo reparto es una nueva decisión del operador.
- El **seguimiento público** nunca revela otros pedidos, paradas ni clientes.
- Una posición GPS desactualizada se muestra como **última posición conocida**, no como ubicación actual.
- Todo cambio de estado queda **auditado**.

Estas reglas no son un capricho técnico: son lo que hace al sistema usable frente a reclamos, disputas y responsabilidades.

## 8. Modelo de negocio

Es una plataforma **B2B multiempresa**: cada empresa de reparto es un espacio aislado dentro del sistema. La empresa de reparto lo opera con sus clientes corporativos y sus motorizados. El destinatario final no paga ni crea cuenta: solo consulta su pedido con un acceso limitado.

Para la demo local, el sistema corre en modo **una sola empresa**, con usuarios de ejemplo.

## 9. Estado y rumbo

Las primeras fases del producto están implementadas localmente: fundaciones, identidad y accesos, catálogos, pedidos, rutas, despacho y ejecución de entregas con evidencia.

Quedan por madurar:

- El **seguimiento público** de pedidos.
- El **GPS en tiempo real** con mapa operativo.
- La **demo integral** con indicadores y pruebas de punta a punta.

La visión es que mañana se pueda conectar a GPS real, geocodificación y analítica sin rehacer el producto.
