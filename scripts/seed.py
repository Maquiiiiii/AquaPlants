"""
Script idempotente de seeding para AquaPlants / AquaBrain.

Puebla Cloud Firestore con:
  - 7 instalaciones (ubicacion_cifrada y token_dispositivo_cifrado en formato v1:salt:iv:cipher)
  - 15 cultivos asociados a las instalaciones
  - 32 sensores distribuidos con tipos, unidades y umbrales compatibles con firestore.rules

Uso:
  python scripts/seed.py          # Crea o actualiza de forma idempotente (merge=True)
  python scripts/seed.py --clean  # Elimina únicamente los documentos creados por este script
"""

from __future__ import annotations

import argparse
import base64
import json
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
        ("INST-01", "Módulo Aeropónico Quillota Norte", "Parcela 14 Sector San Isidro - Quillota", "En línea", recent_iso),
        ("INST-02", "Invernadero Hidropónico Limache", "Camino Troncal Km 18 - Limache", "En línea", recent_iso),
        ("INST-03", "Torre Vertical Providencia", "Av. Providencia 2140 Azotea - Santiago", "En línea", recent_iso),
        ("INST-04", "Invernadero Experimental Talca", "Sector Las Rastras Lote 3 - Talca", "En línea", recent_iso),
        ("INST-05", "Nave NFT Buin Sur", "Camino Alto Jahuel 890 - Buin", "En línea", recent_iso),
        ("INST-06", "Módulo Piloto La Serena", "Parcela 22 Vegas Sur - La Serena", "Desconectado", offline_iso),
        ("INST-07", "Invernadero Acuapónico Valdivia", "Sector Cabo Blanco Km 5 - Valdivia", "En línea", recent_iso),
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
        ("CULT-01", "INST-01", "Lechuga Costina", "2026-11-05", "Activo", 42),
        ("CULT-02", "INST-01", "Albahaca Genovesa", "2026-11-12", "Activo", 35),
        ("CULT-03", "INST-01", "Rúcula", "2026-10-20", "En cosecha", 30),
        ("CULT-04", "INST-02", "Tomate Cherry", "2026-10-08", "Activo", 75),
        ("CULT-05", "INST-02", "Espinaca Baby", "2026-11-18", "Activo", 36),
        ("CULT-06", "INST-03", "Lechuga Marina", "2026-11-01", "En cosecha", 40),
        ("CULT-07", "INST-03", "Menta Piperita", "2026-11-22", "Activo", 45),
        ("CULT-08", "INST-04", "Frutilla Albión", "2026-09-25", "En cosecha", 90),
        ("CULT-09", "INST-04", "Kale Rizado", "2026-11-10", "Activo", 55),
        ("CULT-10", "INST-05", "Lechuga Costina", "2026-11-25", "Activo", 42),
        ("CULT-11", "INST-05", "Cilantro", "2026-11-29", "Activo", 35),
        ("CULT-12", "INST-06", "Espinaca Baby", "2026-09-10", "Inactivo", 36),
        ("CULT-13", "INST-06", "Albahaca Genovesa", "2026-10-14", "Inactivo", 35),
        ("CULT-14", "INST-07", "Tomate Cherry", "2026-10-19", "Activo", 75),
        ("CULT-15", "INST-07", "Frutilla Albión", "2026-11-03", "Activo", 90),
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
        ("SENS-01", "SEN-CAU-11", "INST-01", "ESP32-INST01", "caudal", "L/min", 2.0, 9.0, "Activo"),
        ("SENS-02", "SEN-NUT-11", "INST-01", "ESP32-INST01", "nutrientes", "ppm", 750.0, 1250.0, "Activo"),
        ("SENS-03", "SEN-TMP-11", "INST-01", "ESP32-INST01", "temperatura", "°C", 16.0, 26.0, "Activo"),
        ("SENS-04", "SEN-HUM-11", "INST-01", "ESP32-INST01", "humedad", "%", 55.0, 80.0, "Activo"),
        ("SENS-05", "SEN-NIV-11", "INST-01", "ESP32-INST01", "nivel_reservorio", "%", 25.0, 95.0, "Activo"),

        ("SENS-06", "SEN-CAU-12", "INST-02", "ESP32-INST02", "caudal", "L/min", 3.0, 11.0, "Activo"),
        ("SENS-07", "SEN-NUT-12", "INST-02", "ESP32-INST02", "nutrientes", "mS/cm", 1.4, 2.6, "Activo"),
        ("SENS-08", "SEN-TMP-12", "INST-02", "ESP32-INST02", "temperatura", "°C", 18.0, 28.0, "Activo"),
        ("SENS-09", "SEN-HUM-12", "INST-02", "ESP32-INST02", "humedad", "%", 50.0, 75.0, "Activo"),
        ("SENS-10", "SEN-CON-12", "INST-02", "ESP32-INST02", "consumo_hidrico", "L", 15.0, 60.0, "Activo"),

        ("SENS-11", "SEN-CAU-13", "INST-03", "ESP32-INST03", "caudal", "L/min", 2.5, 8.5, "Activo"),
        ("SENS-12", "SEN-NUT-13", "INST-03", "ESP32-INST03", "nutrientes", "ppm", 700.0, 1150.0, "Activo"),
        ("SENS-13", "SEN-FOT-13", "INST-03", "ESP32-INST03", "fotoperiodo", "horas", 12.0, 16.0, "Activo"),
        ("SENS-14", "SEN-TMP-13", "INST-03", "ESP32-INST03", "temperatura", "°C", 17.0, 25.0, "Activo"),
        ("SENS-15", "SEN-NIV-13", "INST-03", "ESP32-INST03", "nivel_reservorio", "%", 30.0, 90.0, "Activo"),

        ("SENS-16", "SEN-CAU-14", "INST-04", "ESP32-INST04", "caudal", "L/min", 3.5, 12.0, "Activo"),
        ("SENS-17", "SEN-NUT-14", "INST-04", "ESP32-INST04", "nutrientes", "mS/cm", 1.2, 2.2, "Activo"),
        ("SENS-18", "SEN-TMP-14", "INST-04", "ESP32-INST04", "temperatura", "°C", 15.0, 26.0, "Activo"),
        ("SENS-19", "SEN-HUM-14", "INST-04", "ESP32-INST04", "humedad", "%", 60.0, 85.0, "Activo"),
        ("SENS-20", "SEN-FOT-14", "INST-04", "ESP32-INST04", "fotoperiodo", "horas", 10.0, 15.0, "Activo"),

        ("SENS-21", "SEN-CAU-15", "INST-05", "ESP32-INST05", "caudal", "L/min", 4.0, 14.0, "Activo"),
        ("SENS-22", "SEN-NUT-15", "INST-05", "ESP32-INST05", "nutrientes", "ppm", 800.0, 1300.0, "Activo"),
        ("SENS-23", "SEN-CON-15", "INST-05", "ESP32-INST05", "consumo_hidrico", "L", 20.0, 75.0, "Activo"),
        ("SENS-24", "SEN-NIV-15", "INST-05", "ESP32-INST05", "nivel_reservorio", "%", 25.0, 95.0, "Activo"),

        ("SENS-25", "SEN-CAU-16", "INST-06", "ESP32-INST06", "caudal", "L/min", 2.0, 8.0, "Inactivo"),
        ("SENS-26", "SEN-NUT-16", "INST-06", "ESP32-INST06", "nutrientes", "ppm", 650.0, 1100.0, "Inactivo"),
        ("SENS-27", "SEN-TMP-16", "INST-06", "ESP32-INST06", "temperatura", "°C", 16.0, 27.0, "Activo"),
        ("SENS-28", "SEN-HUM-16", "INST-06", "ESP32-INST06", "humedad", "%", 50.0, 78.0, "Activo"),

        ("SENS-29", "SEN-CAU-17", "INST-07", "ESP32-INST07", "caudal", "L/min", 3.0, 10.5, "Activo"),
        ("SENS-30", "SEN-NUT-17", "INST-07", "ESP32-INST07", "nutrientes", "mS/cm", 1.3, 2.4, "Activo"),
        ("SENS-31", "SEN-TMP-17", "INST-07", "ESP32-INST07", "temperatura", "°C", 14.0, 24.0, "Activo"),
        ("SENS-32", "SEN-NIV-17", "INST-07", "ESP32-INST07", "nivel_reservorio", "%", 30.0, 95.0, "Activo"),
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


def run_seed(clean: bool) -> None:
    db, sa_path = init_firestore()
    server_env = load_dotenv_file(SERVER_DIR / ".env")
    key_version, master_secret = load_active_master_key(server_env)

    instalaciones, cultivos, sensores = build_seed_data(key_version, master_secret)

    batch = db.batch()
    if clean:
        for doc_id, _ in sensores:
            batch.delete(db.collection("sensores").document(doc_id))
        for doc_id, _ in cultivos:
            batch.delete(db.collection("cultivos").document(doc_id))
        for doc_id, _ in instalaciones:
            batch.delete(db.collection("instalaciones").document(doc_id))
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
    batch.commit()

    print(f"[SEED] Credencial: {sa_path.name} | Clave AES-GCM: {key_version}")
    print(
        f"[SEED] Escritos/actualizados (idempotente): "
        f"{len(instalaciones)} instalaciones (INST-01..INST-07), "
        f"{len(cultivos)} cultivos (CULT-01..CULT-15) y "
        f"{len(sensores)} sensores (SENS-01..SENS-32)."
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="Seed idempotente de AquaPlants en Firestore.")
    parser.add_argument(
        "--clean",
        action="store_true",
        help="Elimina únicamente los documentos creados por este script.",
    )
    args = parser.parse_args()
    run_seed(clean=args.clean)


if __name__ == "__main__":
    main()
