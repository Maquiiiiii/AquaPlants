"""
Script idempotente de seeding para AquaPlants / AquaBrain.

Puebla Cloud Firestore con:
  - 7 instalaciones (AQP-004..AQP-010, ubicacion_cifrada y token_dispositivo_cifrado en formato v1:salt:iv:cipher)
  - 15 cultivos (CUL-003..CUL-017) asociados a las instalaciones
  - 32 sensores (SEN-<TIPO>-<NN>) distribuidos con tipos, unidades y umbrales compatibles con firestore.rules
  - 14 alertas (ALT-001..ALT-014: 10 resueltas + 4 activas) coherentes con sensores y cultivos reales

Uso:
  python scripts/seed.py          # Crea o actualiza de forma idempotente (merge=True)
  python scripts/seed.py --clean  # Elimina únicamente los documentos creados por este script
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import hmac
import json
import math
import os
import secrets
from datetime import datetime, timedelta, timezone
from pathlib import Path

import firebase_admin
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC
from firebase_admin import credentials, firestore

REPO_ROOT = Path(__file__).resolve().parent.parent
SERVER_DIR = REPO_ROOT / "server"

PBKDF2_ITERATIONS = 210_000
SALT_BYTES = 16
AES_GCM_IV_BYTES = 12
AES_256_KEY_BYTES = 32


def load_dotenv_file(env_path: Path) -> dict[str, str]:
    values: dict[str, str] = {}
    if not env_path.is_file():
        return values
    for raw_line in env_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, val = line.split("=", 1)
        values[key.strip()] = val.strip().strip('"').strip("'")
    return values


def resolve_service_account_path() -> Path:
    env_gac = os.environ.get("GOOGLE_APPLICATION_CREDENTIALS", "").strip()
    if env_gac:
        candidate = Path(env_gac)
        if not candidate.is_absolute():
            candidate = (SERVER_DIR / candidate).resolve()
        if candidate.is_file():
            return candidate

    matches = sorted(SERVER_DIR.glob("*firebase-adminsdk*.json"))
    if matches:
        return matches[0]

    raise FileNotFoundError(
        "No se encontró archivo de cuenta de servicio (*firebase-adminsdk*.json) en server/ "
        "ni se definió GOOGLE_APPLICATION_CREDENTIALS."
    )


def load_active_master_key(server_env: dict[str, str]) -> tuple[str, str]:
    active_version = (
        os.environ.get("CRYPTO_ACTIVE_KEY_VERSION")
        or server_env.get("CRYPTO_ACTIVE_KEY_VERSION")
        or "v1"
    ).strip()

    raw_json = (
        os.environ.get("CRYPTO_MASTER_KEYS_JSON")
        or server_env.get("CRYPTO_MASTER_KEYS_JSON")
        or ""
    ).strip()
    if raw_json:
        keys = json.loads(raw_json)
        if active_version in keys and len(str(keys[active_version])) >= 32:
            return active_version, str(keys[active_version])

    ver_suffix = active_version.upper()
    single_key = (
        os.environ.get(f"CRYPTO_MASTER_KEY_{ver_suffix}")
        or server_env.get(f"CRYPTO_MASTER_KEY_{ver_suffix}")
        or ""
    ).strip()
    if len(single_key) >= 32:
        return active_version, single_key

    raise RuntimeError(
        f"No se encontró clave maestra (>= 32 caracteres) para versión '{active_version}' "
        "en server/.env ni en variables de entorno."
    )


def encrypt_v1_aes_gcm(plain_text: str, version: str, master_secret: str) -> str:
    salt = secrets.token_bytes(SALT_BYTES)
    iv = secrets.token_bytes(AES_GCM_IV_BYTES)
    kdf = PBKDF2HMAC(
        algorithm=hashes.SHA256(),
        length=AES_256_KEY_BYTES,
        salt=salt,
        iterations=PBKDF2_ITERATIONS,
    )
    derived_key = kdf.derive(master_secret.encode("utf-8"))
    cipher_with_tag = AESGCM(derived_key).encrypt(iv, plain_text.encode("utf-8"), None)
    return ":".join(
        [
            version,
            base64.b64encode(salt).decode("ascii"),
            base64.b64encode(iv).decode("ascii"),
            base64.b64encode(cipher_with_tag).decode("ascii"),
        ]
    )


def build_seed_data(key_version: str, master_secret: str) -> tuple[
    list[tuple[str, dict]],
    list[tuple[str, dict]],
    list[tuple[str, dict]],
]:
    now_utc = datetime.now(timezone.utc)
    recent_iso = (now_utc - timedelta(minutes=1)).strftime("%Y-%m-%dT%H:%M:%S.000Z")
    offline_iso = (now_utc - timedelta(hours=3)).strftime("%Y-%m-%dT%H:%M:%S.000Z")

    raw_instalaciones = [
        ("AQP-004", "Módulo Aeropónico Quillota Norte", "Parcela 14 Sector San Isidro - Quillota", "En línea", recent_iso),
        ("AQP-005", "Invernadero Hidropónico Limache", "Camino Troncal Km 18 - Limache", "En línea", recent_iso),
        ("AQP-006", "Torre Vertical Providencia", "Av. Providencia 2140 Azotea - Santiago", "En línea", recent_iso),
        ("AQP-007", "Invernadero Experimental Talca", "Sector Las Rastras Lote 3 - Talca", "En línea", recent_iso),
        ("AQP-008", "Nave NFT Buin Sur", "Camino Alto Jahuel 890 - Buin", "En línea", recent_iso),
        ("AQP-009", "Módulo Piloto La Serena", "Parcela 22 Vegas Sur - La Serena", "Desconectado", offline_iso),
        ("AQP-010", "Invernadero Acuapónico Valdivia", "Sector Cabo Blanco Km 5 - Valdivia", "En línea", recent_iso),
    ]

    instalaciones: list[tuple[str, dict]] = []
    for doc_id, nombre, ubicacion, estado_conexion, ultima_com in raw_instalaciones:
        raw_token = f"AQP-DEV-{doc_id.replace('-', '')}-SEED2026"
        instalaciones.append(
            (
                doc_id,
                {
                    "id_sistema": doc_id,
                    "nombre": nombre,
                    "ubicacion_cifrada": encrypt_v1_aes_gcm(ubicacion, key_version, master_secret),
                    "token_dispositivo_cifrado": encrypt_v1_aes_gcm(raw_token, key_version, master_secret),
                    "estado_conexion": estado_conexion,
                    "ultima_comunicacion": ultima_com,
                },
            )
        )

    raw_cultivos = [
        ("CUL-003", "AQP-004", "Lechuga Costina", "2026-11-26", "Activo", 42),
        ("CUL-004", "AQP-004", "Albahaca Genovesa", "2026-12-01", "Activo", 35),
        ("CUL-005", "AQP-004", "Rúcula", "2026-11-20", "En cosecha", 30),
        ("CUL-006", "AQP-005", "Tomate Cherry", "2026-11-10", "Activo", 75),
        ("CUL-007", "AQP-005", "Espinaca Baby", "2026-12-03", "Activo", 36),
        ("CUL-008", "AQP-006", "Lechuga Marina", "2026-11-22", "En cosecha", 40),
        ("CUL-009", "AQP-006", "Menta Piperita", "2026-12-05", "Activo", 45),
        ("CUL-010", "AQP-007", "Frutilla Albión", "2026-11-05", "En cosecha", 90),
        ("CUL-011", "AQP-007", "Kale Rizado", "2026-11-28", "Activo", 55),
        ("CUL-012", "AQP-008", "Lechuga Costina", "2026-12-06", "Activo", 42),
        ("CUL-013", "AQP-008", "Cilantro", "2026-12-08", "Activo", 35),
        ("CUL-014", "AQP-009", "Espinaca Baby", "2026-11-18", "Inactivo", 36),
        ("CUL-015", "AQP-009", "Albahaca Genovesa", "2026-11-24", "Inactivo", 35),
        ("CUL-016", "AQP-010", "Tomate Cherry", "2026-11-15", "Activo", 75),
        ("CUL-017", "AQP-010", "Frutilla Albión", "2026-11-25", "Activo", 90),
    ]

    cultivos: list[tuple[str, dict]] = [
        (
            doc_id,
            {
                "id_cultivo": doc_id,
                "id_sistema": id_sistema,
                "nombre_planta": nombre_planta,
                "fecha_siembra": fecha_siembra,
                "estado": estado,
                "diasCiclo": dias_ciclo,
            },
        )
        for doc_id, id_sistema, nombre_planta, fecha_siembra, estado, dias_ciclo in raw_cultivos
    ]

    # (doc_id, id_sensor, id_sistema, id_dispositivo, tipo_variable, unidad, min, max, estado)
    raw_sensores = [
        ("SEN-CAU-05", "SEN-CAU-05", "AQP-004", "ESP32-AQP004", "caudal", "L/min", 2.0, 9.0, "Activo"),
        ("SEN-NUT-02", "SEN-NUT-02", "AQP-004", "ESP32-AQP004", "nutrientes", "ppm", 750.0, 1250.0, "Activo"),
        ("SEN-TMP-01", "SEN-TMP-01", "AQP-004", "ESP32-AQP004", "temperatura", "°C", 16.0, 26.0, "Activo"),
        ("SEN-HUM-03", "SEN-HUM-03", "AQP-004", "ESP32-AQP004", "humedad", "%", 55.0, 80.0, "Activo"),
        ("SEN-CON-03", "SEN-CON-03", "AQP-004", "ESP32-AQP004", "consumo_hidrico", "L", 12.0, 50.0, "Activo"),

        ("SEN-CAU-06", "SEN-CAU-06", "AQP-005", "ESP32-AQP005", "caudal", "L/min", 3.0, 11.0, "Activo"),
        ("SEN-NUT-03", "SEN-NUT-03", "AQP-005", "ESP32-AQP005", "nutrientes", "mS/cm", 1.4, 2.6, "Activo"),
        ("SEN-TMP-02", "SEN-TMP-02", "AQP-005", "ESP32-AQP005", "temperatura", "°C", 18.0, 28.0, "Activo"),
        ("SEN-HUM-04", "SEN-HUM-04", "AQP-005", "ESP32-AQP005", "humedad", "%", 50.0, 75.0, "Activo"),
        ("SEN-CON-04", "SEN-CON-04", "AQP-005", "ESP32-AQP005", "consumo_hidrico", "L", 15.0, 60.0, "Activo"),

        ("SEN-CAU-07", "SEN-CAU-07", "AQP-006", "ESP32-AQP006", "caudal", "L/min", 2.5, 8.5, "Activo"),
        ("SEN-NUT-04", "SEN-NUT-04", "AQP-006", "ESP32-AQP006", "nutrientes", "ppm", 700.0, 1150.0, "Activo"),
        ("SEN-FOT-02", "SEN-FOT-02", "AQP-006", "ESP32-AQP006", "fotoperiodo", "horas", 12.0, 16.0, "Activo"),
        ("SEN-TMP-03", "SEN-TMP-03", "AQP-006", "ESP32-AQP006", "temperatura", "°C", 17.0, 25.0, "Activo"),
        ("SEN-CON-05", "SEN-CON-05", "AQP-006", "ESP32-AQP006", "consumo_hidrico", "L", 10.0, 45.0, "Activo"),

        ("SEN-CAU-08", "SEN-CAU-08", "AQP-007", "ESP32-AQP007", "caudal", "L/min", 3.5, 12.0, "Activo"),
        ("SEN-NUT-05", "SEN-NUT-05", "AQP-007", "ESP32-AQP007", "nutrientes", "mS/cm", 1.2, 2.2, "Activo"),
        ("SEN-TMP-04", "SEN-TMP-04", "AQP-007", "ESP32-AQP007", "temperatura", "°C", 15.0, 26.0, "Activo"),
        ("SEN-HUM-05", "SEN-HUM-05", "AQP-007", "ESP32-AQP007", "humedad", "%", 60.0, 85.0, "Activo"),
        ("SEN-CON-06", "SEN-CON-06", "AQP-007", "ESP32-AQP007", "consumo_hidrico", "L", 18.0, 65.0, "Activo"),

        ("SEN-CAU-09", "SEN-CAU-09", "AQP-008", "ESP32-AQP008", "caudal", "L/min", 4.0, 14.0, "Activo"),
        ("SEN-NUT-06", "SEN-NUT-06", "AQP-008", "ESP32-AQP008", "nutrientes", "ppm", 800.0, 1300.0, "Activo"),
        ("SEN-FOT-03", "SEN-FOT-03", "AQP-008", "ESP32-AQP008", "fotoperiodo", "horas", 11.0, 16.0, "Activo"),
        ("SEN-NIV-02", "SEN-NIV-02", "AQP-008", "ESP32-AQP008", "nivel_reservorio", "%", 25.0, 95.0, "Activo"),

        ("SEN-CAU-10", "SEN-CAU-10", "AQP-009", "ESP32-AQP009", "caudal", "L/min", 2.0, 8.0, "Inactivo"),
        ("SEN-NUT-07", "SEN-NUT-07", "AQP-009", "ESP32-AQP009", "nutrientes", "ppm", 650.0, 1100.0, "Inactivo"),
        ("SEN-TMP-05", "SEN-TMP-05", "AQP-009", "ESP32-AQP009", "temperatura", "°C", 16.0, 27.0, "Activo"),
        ("SEN-HUM-06", "SEN-HUM-06", "AQP-009", "ESP32-AQP009", "humedad", "%", 50.0, 78.0, "Activo"),

        ("SEN-CAU-11", "SEN-CAU-11", "AQP-010", "ESP32-AQP010", "caudal", "L/min", 3.0, 10.5, "Activo"),
        ("SEN-NUT-08", "SEN-NUT-08", "AQP-010", "ESP32-AQP010", "nutrientes", "mS/cm", 1.3, 2.4, "Activo"),
        ("SEN-TMP-06", "SEN-TMP-06", "AQP-010", "ESP32-AQP010", "temperatura", "°C", 14.0, 24.0, "Activo"),
        ("SEN-NIV-03", "SEN-NIV-03", "AQP-010", "ESP32-AQP010", "nivel_reservorio", "%", 30.0, 95.0, "Activo"),
    ]

    sensores: list[tuple[str, dict]] = [
        (
            doc_id,
            {
                "id_sensor": id_sensor,
                "id_sistema": id_sistema,
                "id_dispositivo": id_dispositivo,
                "tipo_variable": tipo_variable,
                "unidad": unidad,
                "umbral_min": u_min,
                "umbral_max": u_max,
                "estado": estado,
            },
        )
        for doc_id, id_sensor, id_sistema, id_dispositivo, tipo_variable, unidad, u_min, u_max, estado in raw_sensores
    ]

    return instalaciones, cultivos, sensores


def init_firestore():
    sa_path = resolve_service_account_path()
    if not firebase_admin._apps:
        cred = credentials.Certificate(str(sa_path))
        firebase_admin.initialize_app(cred)
    return firestore.client(), sa_path


def compute_telemetry_hmac(payload: dict, secret: str) -> str:
    canonical = "|".join(
        [
            str(payload["id_sistema"]),
            str(payload["id_dispositivo"]),
            str(payload["id_sensor"]),
            str(payload["tipo_variable"]),
            str(payload["valor"]),
            str(payload["unidad"]),
            str(payload["timestamp"]),
            str(payload["estado_conexion"]),
            "true" if payload["alerta"] else "false",
        ]
    )
    return hmac.new(secret.encode("utf-8"), canonical.encode("utf-8"), hashlib.sha256).hexdigest()


def build_organic_telemetry(hmac_secret: str) -> list[tuple[str, dict]]:
    # 6 sensores principales x 3 lecturas cada 20 min en las últimas 3 h = 18 lecturas orgánicas
    sensor_profiles = [
        ("SEN-CAU-05", "AQP-004", "ESP32-AQP004", "caudal", "L/min", 5.2, 0.8, 2.0, 9.0),
        ("SEN-TMP-01", "AQP-004", "ESP32-AQP004", "temperatura", "°C", 21.4, 1.4, 16.0, 26.0),
        ("SEN-HUM-03", "AQP-004", "ESP32-AQP004", "humedad", "%", 66.0, 4.5, 55.0, 80.0),
        ("SEN-NUT-02", "AQP-004", "ESP32-AQP004", "nutrientes", "ppm", 960.0, 65.0, 750.0, 1250.0),
        ("SEN-FOT-02", "AQP-006", "ESP32-AQP006", "fotoperiodo", "horas", 14.0, 0.8, 12.0, 16.0),
        ("SEN-NIV-02", "AQP-008", "ESP32-AQP008", "nivel_reservorio", "%", 72.0, 5.0, 25.0, 95.0),
    ]

    now_utc = datetime.now(timezone.utc)
    records: list[tuple[str, dict]] = []
    # 18 lecturas espaciadas cada ~15 min (últimas 3 horas) con 1 desviación leve para ~94% cumplimiento
    total_steps = 3
    for s_idx, (id_sen, id_sis, id_disp, tipo, unidad, base_val, amp, u_min, u_max) in enumerate(sensor_profiles):
        for step in range(total_steps):
            minutes_ago = 180 - (step * 60 + s_idx * 8)
            ts_iso = (now_utc - timedelta(minutes=max(2, minutes_ago))).strftime("%Y-%m-%dT%H:%M:%S.000Z")
            wave = math.sin((step + s_idx) * 0.9) * amp
            val = round(base_val + wave, 2)
            # 1 desviación leve en caudal para realismo (~94.4% cumplimiento)
            is_alert = False
            if id_sen == "SEN-CAU-05" and step == 1:
                val = round(u_max + 0.6, 2)
                is_alert = True
            else:
                val = max(u_min + 0.1, min(u_max - 0.1, val))

            payload = {
                "id_sistema": id_sis,
                "id_dispositivo": id_disp,
                "id_sensor": id_sen,
                "tipo_variable": tipo,
                "valor": val,
                "unidad": unidad,
                "timestamp": ts_iso,
                "estado_conexion": "En línea",
                "alerta": is_alert,
            }
            payload["hash_integridad"] = compute_telemetry_hmac(payload, hmac_secret)
            doc_id = f"seed_med_{id_sen.lower().replace('-', '_')}_{step + 1:02d}"
            records.append((doc_id, payload))

    return records


def build_seed_alertas() -> list[tuple[str, dict]]:
    now_utc = datetime.now(timezone.utc)

    # 10 resueltas (timestamps escalonados en últimos 3 días, resolución entre 19 y 91 min)
    resolved_specs = [
        ("ALT-001", "AQP-001", "SEN-CAU-01", "caudal", 6.8, "Mínimo (10)", "Sensor SEN-CAU-01 (caudal) registró 6.8 L/min, por debajo del mínimo (10 L/min).", "Crítica", 68, 24, "Obstrucción", "Limpieza de filtro principal y purga de línea de impulsión"),
        ("ALT-002", "AQP-004", "SEN-TMP-01", "temperatura", 29.4, "Máximo (26)", "Sensor SEN-TMP-01 (temperatura) registró 29.4 °C, por encima del máximo (26 °C).", "Advertencia", 61, 35, "Falla eléctrica", "Reinicio de extractor cenital y apertura de ventilación lateral"),
        ("ALT-003", "AQP-004", "SEN-NUT-02", "nutrientes", 1480.0, "Máximo (1250)", "Sensor SEN-NUT-02 (nutrientes) registró 1480 ppm, por encima del máximo (1250 ppm).", "Advertencia", 52, 42, "Error de dosificación", "Dilución controlada con agua osmotizada y recalibración de bomba peristáltica"),
        ("ALT-004", "AQP-005", "SEN-HUM-04", "humedad", 84.5, "Máximo (75)", "Sensor SEN-HUM-04 (humedad) registró 84.5 %, por encima del máximo (75 %).", "Advertencia", 45, 55, "Otro", "Activación de ciclo de deshumidificación y circulación de aire"),
        ("ALT-005", "AQP-008", "SEN-NIV-02", "nivel_reservorio", 18.0, "Mínimo (25)", "Sensor SEN-NIV-02 (nivel_reservorio) registró 18 %, por debajo del mínimo (25 %).", "Crítica", 38, 19, "Fuga", "Reparación de acople en retorno y reposición de nivel de estanque"),
        ("ALT-006", "AQP-002", "SEN-CAU-03", "caudal", 27.6, "Máximo (22)", "Sensor SEN-CAU-03 (caudal) registró 27.6 L/min, por encima del máximo (22 L/min).", "Crítica", 31, 68, "Fuga", "Regulación de válvula de bypass y sellado de derivación"),
        ("ALT-007", "AQP-006", "SEN-TMP-03", "temperatura", 13.8, "Mínimo (17)", "Sensor SEN-TMP-03 (temperatura) registró 13.8 °C, por debajo del mínimo (17 °C).", "Advertencia", 24, 48, "Falla eléctrica", "Reposición de termostato nocturno y cierre de cortina térmica"),
        ("ALT-008", "AQP-007", "SEN-NUT-05", "nutrientes", 2.75, "Máximo (2.2)", "Sensor SEN-NUT-05 (nutrientes) registró 2.75 mS/cm, por encima del máximo (2.2 mS/cm).", "Crítica", 17, 82, "Error de dosificación", "Recambio parcial de solución nutritiva y verificación de conductivímetro"),
        ("ALT-009", "AQP-010", "SEN-NIV-03", "nivel_reservorio", 21.5, "Mínimo (30)", "Sensor SEN-NIV-03 (nivel_reservorio) registró 21.5 %, por debajo del mínimo (30 %).", "Crítica", 11, 91, "Sensor descalibrado", "Recalibración de sonda ultrasónica y verificación visual de nivel"),
        ("ALT-010", "AQP-005", "SEN-CAU-06", "caudal", 1.9, "Mínimo (3)", "Sensor SEN-CAU-06 (caudal) registró 1.9 L/min, por debajo del mínimo (3 L/min).", "Crítica", 6, 29, "Obstrucción", "Desobstrucción de boquillas nebulizadoras en módulo NFT"),
    ]

    alertas: list[tuple[str, dict]] = []
    for doc_id, id_sis, id_sen, tipo, valor, umbral_sup, msg, nivel, hours_ago, resolve_min, causa, accion in resolved_specs:
        ts_dt = now_utc - timedelta(hours=hours_ago)
        res_dt = ts_dt + timedelta(minutes=resolve_min)
        alertas.append(
            (
                doc_id,
                {
                    "id_sistema": id_sis,
                    "id_sensor": id_sen,
                    "tipo_variable": tipo,
                    "valor_registrado": valor,
                    "umbral_superado": umbral_sup,
                    "mensaje": msg,
                    "nivel": nivel,
                    "estado": "Resuelta",
                    "timestamp": ts_dt.strftime("%Y-%m-%dT%H:%M:%S.000Z"),
                    "causa_raiz": causa,
                    "resuelta_por": "admin@aquaplants.cl",
                    "resuelta_por_uid": "seed-admin",
                    "resuelta_en": res_dt.strftime("%Y-%m-%dT%H:%M:%S.000Z"),
                    "accion_correctiva": accion,
                },
            )
        )

    # 4 activas (2 Crítica + 2 Advertencia) en 3 instalaciones con cultivos activos
    active_specs = [
        ("ALT-011", "AQP-004", "SEN-CAU-05", "caudal", 11.4, "Máximo (9)", "Sensor SEN-CAU-05 (caudal) registró 11.4 L/min, por encima del máximo (9 L/min).", "Crítica", 45),
        ("ALT-012", "AQP-004", "SEN-TMP-01", "temperatura", 28.5, "Máximo (26)", "Sensor SEN-TMP-01 (temperatura) registró 28.5 °C, por encima del máximo (26 °C).", "Advertencia", 32),
        ("ALT-013", "AQP-008", "SEN-NIV-02", "nivel_reservorio", 4.5, "Nivel crítico (<= 5%)", "Sensor SEN-NIV-02 (nivel_reservorio) registró 4.5 %, riesgo de cavitación de bomba (umbral <= 25 %).", "Crítica", 18),
        ("ALT-014", "AQP-005", "SEN-HUM-04", "humedad", 82.0, "Máximo (75)", "Sensor SEN-HUM-04 (humedad) registró 82 %, por encima del máximo (75 %).", "Advertencia", 12),
    ]

    for doc_id, id_sis, id_sen, tipo, valor, umbral_sup, msg, nivel, mins_ago in active_specs:
        ts_dt = now_utc - timedelta(minutes=mins_ago)
        alertas.append(
            (
                doc_id,
                {
                    "id_sistema": id_sis,
                    "id_sensor": id_sen,
                    "tipo_variable": tipo,
                    "valor_registrado": valor,
                    "umbral_superado": umbral_sup,
                    "mensaje": msg,
                    "nivel": nivel,
                    "estado": "Activa",
                    "timestamp": ts_dt.strftime("%Y-%m-%dT%H:%M:%S.000Z"),
                },
            )
        )

    return alertas


def run_seed(clean: bool, with_telemetry: bool = False) -> None:
    db, sa_path = init_firestore()
    server_env = load_dotenv_file(SERVER_DIR / ".env")
    key_version, master_secret = load_active_master_key(server_env)

    instalaciones, cultivos, sensores = build_seed_data(key_version, master_secret)
    alertas = build_seed_alertas()

    batch = db.batch()
    if clean:
        for doc_id, _ in alertas:
            batch.delete(db.collection("alertas").document(doc_id))
        for doc_id, _ in sensores:
            batch.delete(db.collection("sensores").document(doc_id))
        for doc_id, _ in cultivos:
            batch.delete(db.collection("cultivos").document(doc_id))
        for doc_id, _ in instalaciones:
            batch.delete(db.collection("instalaciones").document(doc_id))
        if with_telemetry:
            hmac_secret = (os.environ.get("TELEMETRY_HMAC_SECRET") or server_env.get("TELEMETRY_HMAC_SECRET") or "").strip()
            if hmac_secret:
                for doc_id, _ in build_organic_telemetry(hmac_secret):
                    batch.delete(db.collection("mediciones").document(doc_id))
        batch.commit()
        print(f"[CLEAN] Credencial: {sa_path.name}")
        print(
            f"[CLEAN] Eliminados {len(instalaciones)} instalaciones, "
            f"{len(cultivos)} cultivos y {len(sensores)} sensores del seed."
        )
        return

    for doc_id, data in instalaciones:
        batch.set(db.collection("instalaciones").document(doc_id), data, merge=True)
    for doc_id, data in cultivos:
        batch.set(db.collection("cultivos").document(doc_id), data, merge=True)
    for doc_id, data in sensores:
        batch.set(db.collection("sensores").document(doc_id), data, merge=True)
    for doc_id, data in alertas:
        batch.set(db.collection("alertas").document(doc_id), data, merge=True)

    med_count = 0
    if with_telemetry:
        hmac_secret = (
            os.environ.get("TELEMETRY_HMAC_SECRET")
            or server_env.get("TELEMETRY_HMAC_SECRET")
            or ""
        ).strip()
        if len(hmac_secret) < 32:
            raise RuntimeError("Se requiere TELEMETRY_HMAC_SECRET (>= 32 chars) para firmar telemetría.")
        telemetry_rows = build_organic_telemetry(hmac_secret)
        for doc_id, data in telemetry_rows:
            batch.set(db.collection("mediciones").document(doc_id), data, merge=True)
        med_count = len(telemetry_rows)

    batch.commit()

    print(f"[SEED] Credencial: {sa_path.name} | Clave AES-GCM: {key_version}")
    print(
        f"[SEED] Escritos/actualizados (idempotente): "
        f"{len(instalaciones)} instalaciones (AQP-004..AQP-010), "
        f"{len(cultivos)} cultivos (CUL-003..CUL-017), "
        f"{len(sensores)} sensores (SEN-<TIPO>-<NN>) y "
        f"{len(alertas)} alertas (ALT-001..ALT-014: 10 resueltas, 4 activas)"
        + (f" y {med_count} mediciones orgánicas." if med_count > 0 else ".")
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="Seed idempotente de AquaPlants en Firestore.")
    parser.add_argument(
        "--clean",
        action="store_true",
        help="Elimina únicamente los documentos creados por este script.",
    )
    parser.add_argument(
        "--with-telemetry",
        action="store_true",
        help="Incluye 18 lecturas históricas orgánicas firmadas con HMAC-SHA-256.",
    )
    args = parser.parse_args()
    run_seed(clean=args.clean, with_telemetry=args.with_telemetry)


if __name__ == "__main__":
    main()
