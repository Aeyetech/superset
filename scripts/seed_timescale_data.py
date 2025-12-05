#!/usr/bin/env python3
#
# Licensed to the Apache Software Foundation (ASF) under one or more
# contributor license agreements.  See the NOTICE file distributed with
# this work for additional information regarding copyright ownership.
# The ASF licenses this file to You under the Apache License, Version 2.0
# (the "License"); you may not use this file except in compliance with
# the License.  You may obtain a copy of the License at
#
#    http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.

"""
Script to seed TimescaleDB tables with sample data.

This script creates the alarms, business, and operations tables
and populates them with realistic sample data spanning the last 30 days.
"""

import os
import random
import sys
from datetime import datetime, timedelta
from typing import Any

import psycopg2
from psycopg2 import sql
from psycopg2.extensions import ISOLATION_LEVEL_AUTOCOMMIT


def get_db_connection() -> psycopg2.extensions.connection:
    """Get database connection from environment variables or use defaults."""
    db_host = os.getenv("DATABASE_HOST", "localhost")
    db_port = os.getenv("DATABASE_PORT", "5432")
    db_user = os.getenv("DATABASE_USER", "superset")
    db_password = os.getenv("DATABASE_PASSWORD", "superset")
    db_name = os.getenv("DATABASE_DB", "superset")

    try:
        conn = psycopg2.connect(
            host=db_host,
            port=db_port,
            user=db_user,
            password=db_password,
            database=db_name,
        )
        return conn
    except psycopg2.Error as e:
        print(f"Error connecting to database: {e}")
        sys.exit(1)


def enable_extensions(conn: psycopg2.extensions.connection) -> None:
    """Enable required PostgreSQL extensions."""
    with conn.cursor() as cur:
        # Enable UUID extension
        try:
            cur.execute('CREATE EXTENSION IF NOT EXISTS "uuid-ossp"')
            conn.commit()
            print("✓ Enabled uuid-ossp extension")
        except psycopg2.Error as e:
            print(f"Warning: Could not enable uuid-ossp: {e}")
            conn.rollback()

        # Try to enable TimescaleDB extension
        try:
            conn.set_isolation_level(ISOLATION_LEVEL_AUTOCOMMIT)
            cur.execute("CREATE EXTENSION IF NOT EXISTS timescaledb CASCADE")
            conn.set_isolation_level(psycopg2.extensions.ISOLATION_LEVEL_READ_COMMITTED)
            print("✓ Enabled TimescaleDB extension")
        except psycopg2.Error:
            conn.set_isolation_level(psycopg2.extensions.ISOLATION_LEVEL_READ_COMMITTED)
            print("ℹ TimescaleDB extension not available, using regular tables")


def create_tables(conn: psycopg2.extensions.connection) -> None:
    """Create the alarms, business, and operations tables."""
    with conn.cursor() as cur:
        # Create alarms table
        cur.execute("""
            CREATE TABLE IF NOT EXISTS alarms (
                service TEXT NOT NULL,
                tin TIMESTAMP,
                seconds NUMERIC NOT NULL,
                timestamp TIMESTAMP NOT NULL,
                roi_name TEXT NOT NULL,
                source_id NUMERIC NOT NULL,
                branch_id TEXT NOT NULL,
                video_path TEXT NOT NULL,
                alarm_id uuid DEFAULT uuid_generate_v4()
            )
        """)

        # Create business table
        cur.execute("""
            CREATE TABLE IF NOT EXISTS business (
                service TEXT NOT NULL,
                timestamp TIMESTAMP NOT NULL,
                tin TIMESTAMP,
                tout TIMESTAMP,
                seconds NUMERIC NOT NULL,
                roi_name TEXT NOT NULL,
                source_id NUMERIC NOT NULL,
                branch_id TEXT NOT NULL
            )
        """)

        # Create operations table
        cur.execute("""
            CREATE TABLE IF NOT EXISTS operations (
                service TEXT NOT NULL,
                action TEXT NOT NULL,
                gender TEXT NOT NULL,
                age_group TEXT NOT NULL,
                timestamp TIMESTAMP NOT NULL,
                source_id NUMERIC NOT NULL,
                branch_id TEXT NOT NULL
            )
        """)

        conn.commit()
        print("✓ Created tables: alarms, business, operations")


def create_hypertables(conn: psycopg2.extensions.connection) -> None:
    """Create TimescaleDB hypertables if TimescaleDB is available."""
    with conn.cursor() as cur:
        # Check if TimescaleDB is available
        cur.execute("""
            SELECT EXISTS (
                SELECT 1 FROM pg_extension WHERE extname = 'timescaledb'
            )
        """)
        has_timescaledb = cur.fetchone()[0]

        if not has_timescaledb:
            print("ℹ TimescaleDB not available, skipping hypertable creation")
            return

        tables = [
            ("alarms", "timestamp"),
            ("business", "timestamp"),
            ("operations", "timestamp"),
        ]

        for table_name, time_column in tables:
            try:
                # Check if hypertable already exists
                cur.execute("""
                    SELECT EXISTS (
                        SELECT 1 FROM timescaledb_information.hypertables
                        WHERE hypertable_name = %s
                    )
                """, (table_name,))
                exists = cur.fetchone()[0]

                if not exists:
                    # Use proper SQL escaping for the function call
                    # create_hypertable expects: (relation regclass, time_column_name name, ...)
                    cur.execute(
                        sql.SQL("SELECT create_hypertable({}, {}, if_not_exists => TRUE, migrate_data => true)").format(
                            sql.Identifier(table_name),
                            sql.Identifier(time_column),
                        )
                    )
                    print(f"✓ Created hypertable: {table_name}")
                else:
                    print(f"ℹ Hypertable {table_name} already exists")
            except psycopg2.Error as e:
                print(f"Warning: Could not create hypertable for {table_name}: {e}")
                conn.rollback()

        conn.commit()


def generate_alarms_data(
    start_date: datetime, end_date: datetime, interval_hours: int = 2
) -> list[tuple[Any, ...]]:
    """Generate sample alarms data."""
    services = ["security", "monitoring", "surveillance", "analytics", "detection"]
    roi_names = [
        "entrance",
        "exit",
        "parking_lot",
        "lobby",
        "checkout",
        "warehouse",
        "loading_dock",
    ]
    branch_ids = ["BR001", "BR002", "BR003", "BR004", "BR005", "BR010", "BR015", "BR020"]

    data = []
    current = start_date

    while current <= end_date:
        service = random.choice(services)
        roi_name = random.choice(roi_names)
        source_id = random.randint(1, 50)
        branch_id = random.choice(branch_ids)
        seconds = round(random.uniform(10, 310), 2)
        tin = current - timedelta(minutes=random.randint(1, 5))
        video_path = (
            f"/videos/camera_{random.randint(1, 50)}/recording_"
            f"{current.strftime('%Y%m%d_%H%M%S')}.mp4"
        )

        data.append((service, tin, seconds, current, roi_name, source_id, branch_id, video_path))
        current += timedelta(hours=interval_hours)

    return data


def generate_business_data(
    start_date: datetime, end_date: datetime, interval_minutes: int = 30
) -> list[tuple[Any, ...]]:
    """Generate sample business data."""
    services = ["retail", "restaurant", "banking", "healthcare", "hospitality"]
    roi_names = [
        "checkout",
        "dining_area",
        "service_counter",
        "waiting_room",
        "reception",
    ]
    branch_ids = ["BR001", "BR002", "BR003", "BR004", "BR005", "BR010", "BR015", "BR020"]

    data = []
    current = start_date

    while current <= end_date:
        service = random.choice(services)
        roi_name = random.choice(roi_names)
        source_id = random.randint(1, 50)
        branch_id = random.choice(branch_ids)
        seconds = round(random.uniform(30, 630), 2)
        tin = current - timedelta(minutes=random.randint(1, 10))
        tout = current + timedelta(minutes=random.randint(1, 5))

        data.append((service, current, tin, tout, seconds, roi_name, source_id, branch_id))
        current += timedelta(minutes=interval_minutes)

    return data


def generate_operations_data(
    start_date: datetime, end_date: datetime, interval_minutes: int = 15
) -> list[tuple[Any, ...]]:
    """Generate sample operations data."""
    services = ["retail", "restaurant", "banking", "healthcare", "hospitality"]
    actions = ["enter", "exit", "purchase", "return", "inquiry", "service", "checkout"]
    genders = ["male", "female", "other", "unknown"]
    age_groups = ["child", "teen", "adult", "senior"]
    branch_ids = ["BR001", "BR002", "BR003", "BR004", "BR005", "BR010", "BR015", "BR020"]

    data = []
    current = start_date

    while current <= end_date:
        service = random.choice(services)
        action = random.choice(actions)
        gender = random.choice(genders)
        age_group = random.choice(age_groups)
        source_id = random.randint(1, 50)
        branch_id = random.choice(branch_ids)

        data.append((service, action, gender, age_group, current, source_id, branch_id))
        current += timedelta(minutes=interval_minutes)

    return data


def seed_data(conn: psycopg2.extensions.connection, days: int = 30) -> None:
    """Seed all tables with sample data."""
    end_date = datetime.now()
    start_date = end_date - timedelta(days=days)

    print(f"\nGenerating sample data from {start_date.date()} to {end_date.date()}...")

    # Seed alarms
    print("\nSeeding alarms table...")
    alarms_data = generate_alarms_data(start_date, end_date, interval_hours=2)
    with conn.cursor() as cur:
        cur.executemany(
            """
            INSERT INTO alarms (service, tin, seconds, timestamp, roi_name, source_id, branch_id, video_path)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
            ON CONFLICT DO NOTHING
            """,
            alarms_data,
        )
        conn.commit()
        print(f"✓ Inserted {len(alarms_data)} rows into alarms")

    # Seed business
    print("Seeding business table...")
    business_data = generate_business_data(start_date, end_date, interval_minutes=30)
    with conn.cursor() as cur:
        cur.executemany(
            """
            INSERT INTO business (service, timestamp, tin, tout, seconds, roi_name, source_id, branch_id)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
            ON CONFLICT DO NOTHING
            """,
            business_data,
        )
        conn.commit()
        print(f"✓ Inserted {len(business_data)} rows into business")

    # Seed operations
    print("Seeding operations table...")
    operations_data = generate_operations_data(start_date, end_date, interval_minutes=15)
    with conn.cursor() as cur:
        cur.executemany(
            """
            INSERT INTO operations (service, action, gender, age_group, timestamp, source_id, branch_id)
            VALUES (%s, %s, %s, %s, %s, %s, %s)
            ON CONFLICT DO NOTHING
            """,
            operations_data,
        )
        conn.commit()
        print(f"✓ Inserted {len(operations_data)} rows into operations")


def print_summary(conn: psycopg2.extensions.connection) -> None:
    """Print summary of seeded data."""
    print("\n" + "=" * 60)
    print("SEED DATA SUMMARY")
    print("=" * 60)

    with conn.cursor() as cur:
        for table in ["alarms", "business", "operations"]:
            cur.execute(
                f"""
                SELECT 
                    COUNT(*) as row_count,
                    MIN(timestamp) as earliest,
                    MAX(timestamp) as latest
                FROM {table}
                """
            )
            result = cur.fetchone()
            print(f"\n{table.upper()}:")
            print(f"  Rows: {result[0]:,}")
            print(f"  Earliest: {result[1]}")
            print(f"  Latest: {result[2]}")

    print("\n" + "=" * 60)


def main() -> None:
    """Main function to seed the database."""
    print("=" * 60)
    print("TimescaleDB Data Seeding Script")
    print("=" * 60)

    # Connect to database
    print("\nConnecting to database...")
    conn = get_db_connection()
    print("✓ Connected to database")

    try:
        # Enable extensions
        print("\nEnabling extensions...")
        enable_extensions(conn)

        # Create tables
        print("\nCreating tables...")
        create_tables(conn)

        # Create hypertables
        print("\nCreating hypertables...")
        create_hypertables(conn)

        # Seed data
        days = int(os.getenv("SEED_DAYS", "30"))
        seed_data(conn, days=days)

        # Print summary
        print_summary(conn)

        print("\n✓ Seeding completed successfully!")

    except Exception as e:
        print(f"\n✗ Error during seeding: {e}")
        conn.rollback()
        sys.exit(1)
    finally:
        conn.close()


if __name__ == "__main__":
    main()

