#!/bin/bash
# Créée au premier démarrage de la base, par l'entrée pointée de l'image postgres
# (scripts/db est monté dans /docker-entrypoint-initdb.d par compose.yml).
#
# Les suites d'intégration vident la table `payments` avant et après chaque cas :
# `deleteMany` ne fait pas de détail. Elles doivent donc viser une base séparée,
# sinon `npm run test:db` efface les lignes que tu es en train d'observer.
#
# Sur une machine où la base existe déjà, le même effet en une commande :
#
#   docker compose exec payment-db \
#     psql -U polybird -d postgres -c "create database payments_test owner polybird"
set -euo pipefail

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<-EOSQL
	CREATE DATABASE payments_test OWNER $POSTGRES_USER;
EOSQL

echo "base payments_test créée"
