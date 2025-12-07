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

# Configuration constants
BRANCH_IDS = [
    "5th settlement",
    "Mosadak",
    "Joseph Tito",
    "Avenue obour",
    "Nasr City",
    "Heliopolis",
    "Maadi",
    "Zamalek",
    "New Cairo",
]

ALARM_SERVICES = {
    "intrusion": {
        "roi_prefixes": ["Zone", "Camera", "Entrance", "Exit"],
        "roi_suffixes": ["IN", "INT", "AL"],
    },
    "cash-detection": {
        "roi_prefixes": ["Counter", "ATM", "Cash", "Teller"],
        "roi_suffixes": ["CD", "CASH", "DT"],
    },
    "unusual-behavior": {
        "roi_prefixes": ["ATM", "Camera", "Zone"],
        "roi_suffixes": ["UB", "AL", "DT", "MD"],
    },
    "safe-intrusion": {
        "roi_prefixes": ["Safe", "Vault", "Security"],
        "roi_suffixes": ["SI", "SAFE", "IN"],
    },
    "abandoned-object-detection": {
        "roi_prefixes": ["Zone", "Area", "Lobby", "Hall"],
        "roi_suffixes": ["AOD", "ABD", "OBJ"],
    },
    "loitering": {
        "roi_prefixes": ["Zone", "Area", "Lobby", "Entrance"],
        "roi_suffixes": ["LOI", "LT", "LTR"],
    },
    "overcrowd": {
        "roi_prefixes": ["Zone", "Area", "Lobby", "Hall"],
        "roi_suffixes": ["OC", "OVC", "CRD"],
    },
}

BUSINESS_SERVICES = {
    "service-mean-time": {
        "roi_prefixes": ["ATM", "Counter", "Service", "Teller", "Customer Service"],
        "roi_suffixes": ["SMT", "CTR", "SRV"],
    },
    "employee-performance": {
        "employee_types": ["Teller", "Customer Service"],
        "roi_suffixes": ["EMP"],
    },
}

OPERATIONS_ACTIONS = ["in", "out"]
GENDERS = ["male", "female", "other", "unknown"]
AGE_GROUPS = ["16-30", "31-45", "46-60", "61+", "0-15"]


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
    start_date: datetime, end_date: datetime, alarms_per_day: int = 50
) -> list[tuple[Any, ...]]:
    """Generate alarms data for all configured services across the date range.
    
    Args:
        start_date: Start date for data generation
        end_date: End date for data generation
        alarms_per_day: Number of alarms to generate per day per service
    """
    data = []
    current_date = start_date.replace(hour=0, minute=0, second=0, microsecond=0)
    end_date_normalized = end_date.replace(hour=23, minute=59, second=59, microsecond=999999)
    
    while current_date <= end_date_normalized:
        # Generate alarms for each service type
        for service, config in ALARM_SERVICES.items():
            roi_prefixes = config["roi_prefixes"]
            roi_suffixes = config["roi_suffixes"]
            
            # Generate alarms throughout the day
            for _ in range(alarms_per_day):
                # Random time during the day
                hour = random.randint(0, 23)
                minute = random.randint(0, 59)
                second = random.randint(0, 59)
                timestamp = current_date.replace(hour=hour, minute=minute, second=second, microsecond=0)
                
                # Generate ROI name
                roi_number = random.randint(100, 9999)
                roi_prefix = random.choice(roi_prefixes)
                roi_suffix = random.choice(roi_suffixes)
                roi_name = f"{roi_prefix} {roi_number} {roi_suffix}"
                
                source_id = random.randint(0, 50)
                branch_id = random.choice(BRANCH_IDS)
                seconds = random.randint(0, 300)
                tin = timestamp
                video_path = (
                    f"/Records/{service}_{source_id}_"
                    f"{timestamp.strftime('%Y-%m-%dT%H:%M:%S')}.mp4"
                )
                
                data.append((service, tin, seconds, timestamp, roi_name, source_id, branch_id, video_path))
        
        current_date += timedelta(days=1)
    
    return data


def generate_business_operations_pairs(
    start_date: datetime,
    end_date: datetime,
    service: str = "service-mean-time",
    employee_type: str | None = None,
    records_per_day: int = 20,
) -> tuple[list[tuple[Any, ...]], list[tuple[Any, ...]]]:
    """Generate matching business and operations records with same timestamps for JOIN.
    
    Args:
        start_date: Start date for data generation
        end_date: End date for data generation
        service: Business service type (service-mean-time or employee-performance)
        employee_type: Employee type for ROI name (Teller, Customer Service, or None for random)
        records_per_day: Number of matching pairs to generate per day
    """
    service_operations = "in-out-count"
    business_data = []
    operations_data = []
    
    current_date = start_date.replace(hour=0, minute=0, second=0, microsecond=0)
    end_date_normalized = end_date.replace(hour=23, minute=59, second=59, microsecond=999999)
    
    config = BUSINESS_SERVICES.get(service, BUSINESS_SERVICES["service-mean-time"])
    
    while current_date <= end_date_normalized:
        for _ in range(records_per_day):
            # Random time during the day
            hour = random.randint(8, 20)
            minute = random.randint(0, 59)
            second = random.randint(0, 59)
            timestamp = current_date.replace(hour=hour, minute=minute, second=second, microsecond=0)
            
            branch_id = random.choice(BRANCH_IDS)
            source_id = random.randint(0, 50)
            
            # Generate ROI name based on service type
            roi_number = random.randint(100, 9999)
            if service == "service-mean-time":
                if employee_type:
                    roi_name = f"{employee_type} {roi_number} SMT"
                else:
                    # Random selection: 40% Teller, 40% Customer Service, 20% other
                    rand_val = random.random()
                    if rand_val < 0.4:
                        roi_name = f"Teller {roi_number} SMT"
                    elif rand_val < 0.8:
                        roi_name = f"Customer Service {roi_number} SMT"
                    else:
                        prefix = random.choice(config["roi_prefixes"])
                        suffix = random.choice(config["roi_suffixes"])
                        roi_name = f"{prefix} {roi_number} {suffix}"
                
                # Calculate tin and tout
                tin_offset_ms = random.randint(10000, 300000)
                tin = timestamp - timedelta(seconds=tin_offset_ms / 1000.0)
                tout = tin + timedelta(seconds=157)
                seconds = 157
            else:  # employee-performance
                if not employee_type:
                    employee_type = random.choice(config["employee_types"])
                roi_name = f"{employee_type} {roi_number} EMP"
                
                # Calculate tin and tout for employee performance
                tin_offset_ms = random.randint(10000, 60000)
                tin = timestamp - timedelta(seconds=tin_offset_ms / 1000.0)
                session_seconds = random.randint(60, 600)  # 1-10 minutes per session
                tout = tin + timedelta(seconds=session_seconds)
                seconds = session_seconds
            
            # Generate operations record
            action = random.choice(OPERATIONS_ACTIONS)
            gender = random.choice(GENDERS)
            age_group = random.choice(AGE_GROUPS)
            
            business_data.append((service, timestamp, tin, tout, seconds, roi_name, source_id, branch_id))
            operations_data.append((service_operations, action, gender, age_group, timestamp, source_id, branch_id))
        
        current_date += timedelta(days=1)
    
    return business_data, operations_data


def generate_employee_performance_data(
    start_date: datetime,
    end_date: datetime,
    employee_type: str | None = None,
    min_hours: float = 1.0,
    max_hours: float = 12.0,
) -> tuple[list[tuple[Any, ...]], list[tuple[Any, ...]]]:
    """Generate employee-performance data with configurable employee types.
    
    Args:
        start_date: Start date for data generation
        end_date: End date for data generation
        employee_type: Employee type (Teller, Customer Service, or None for random)
        min_hours: Minimum working hours per day
        max_hours: Maximum working hours per day
    """
    """Generate employee-performance data matching query requirements.
    
    Generates data with:
    - service = 'employee-performance'
    - roi_name LIKE 'Teller % EMP'
    - branch_id randomly selected from branch_ids list
    - seconds per day/employee between 1.5 hours (5400s) and 12 hours (43200s)
    """
    service_business = "employee-performance"
    service_operations = "in-out-count"
    config = BUSINESS_SERVICES["employee-performance"]
    
    if not employee_type:
        employee_type = random.choice(config["employee_types"])
    
    business_data = []
    operations_data = []
    
    current_date = start_date.replace(hour=0, minute=0, second=0, microsecond=0)
    end_date_normalized = end_date.replace(hour=23, minute=59, second=59, microsecond=999999)
    
    while current_date <= end_date_normalized:
        # Generate 3-5 employees per day
        num_employees = random.randint(3, 5)
        employee_numbers = random.sample(range(100, 9999), num_employees)
        
        for emp_num in employee_numbers:
            branch_id = random.choice(BRANCH_IDS)
            
            # Calculate total seconds based on min/max hours
            min_seconds = int(min_hours * 3600)
            max_seconds = int(max_hours * 3600) - 1  # Ensure < max for HAVING clauses
            total_seconds = random.randint(min_seconds, max_seconds)
            
            # Split into 3-8 work sessions
            num_sessions = random.randint(3, 8)
            seconds_per_session = total_seconds // num_sessions
            remaining_seconds = total_seconds % num_sessions
            
            # Generate session times
            session_times = []
            for _ in range(num_sessions):
                hour = random.randint(8, 20)
                minute = random.randint(0, 59)
                session_time = current_date.replace(hour=hour, minute=minute, second=0, microsecond=0)
                session_time += timedelta(minutes=random.randint(0, 10))
                session_times.append(session_time)
            
            session_times.sort()
            
            # Generate records for each session
            for i, session_time in enumerate(session_times):
                session_seconds = seconds_per_session + (remaining_seconds if i == 0 else 0)
                
                tin_offset_ms = random.randint(10000, 60000)
                tin = session_time - timedelta(seconds=tin_offset_ms / 1000.0)
                tout = tin + timedelta(seconds=session_seconds)
                
                roi_name = f"{employee_type} {emp_num} EMP"
                source_id = random.randint(0, 50)
                
                action = random.choice(OPERATIONS_ACTIONS)
                gender = random.choice(GENDERS)
                age_group = random.choice(AGE_GROUPS)
                
                business_data.append((
                    service_business, session_time, tin, tout,
                    session_seconds, roi_name, source_id, branch_id
                ))
                operations_data.append((
                    service_operations, action, gender, age_group,
                    session_time, source_id, branch_id
                ))
        
        current_date += timedelta(days=1)
    
    return business_data, operations_data


def generate_smt_data_with_count_range(
    start_date: datetime,
    end_date: datetime,
    employee_type: str,
    min_count: int = 11,
    max_count: int = 59,
) -> tuple[list[tuple[Any, ...]], list[tuple[Any, ...]]]:
    """Generate service-mean-time data with specific count range per employee per day.
    
    Args:
        start_date: Start date for data generation
        end_date: End date for data generation
        employee_type: Employee type (Teller or Customer Service)
        min_count: Minimum records per employee per day
        max_count: Maximum records per employee per day
    """
    service = "service-mean-time"
    service_operations = "in-out-count"
    business_data = []
    operations_data = []
    
    current_date = start_date.replace(hour=0, minute=0, second=0, microsecond=0)
    end_date_normalized = end_date.replace(hour=23, minute=59, second=59, microsecond=999999)
    
    while current_date <= end_date_normalized:
        num_employees = random.randint(3, 5)
        employee_numbers = random.sample(range(100, 9999), num_employees)
        
        for emp_num in employee_numbers:
            branch_id = random.choice(BRANCH_IDS)
            num_records = random.randint(min_count, max_count)
            
            record_times = []
            for _ in range(num_records):
                hour = random.randint(8, 20)
                minute = random.randint(0, 59)
                second = random.randint(0, 59)
                record_time = current_date.replace(hour=hour, minute=minute, second=second, microsecond=0)
                record_times.append(record_time)
            
            record_times.sort()
            
            for record_time in record_times:
                tin_offset_ms = random.randint(10000, 300000)
                tin = record_time - timedelta(seconds=tin_offset_ms / 1000.0)
                tout = tin + timedelta(seconds=157)
                seconds = 157
                
                roi_name = f"{employee_type} {emp_num} SMT"
                source_id = random.randint(0, 50)
                
                action = random.choice(OPERATIONS_ACTIONS)
                gender = random.choice(GENDERS)
                age_group = random.choice(AGE_GROUPS)
                
                business_data.append((service, record_time, tin, tout, seconds, roi_name, source_id, branch_id))
                operations_data.append((service_operations, action, gender, age_group, record_time, source_id, branch_id))
        
        current_date += timedelta(days=1)
    
    return business_data, operations_data


def generate_business_data(
    start_date: datetime, end_date: datetime, records_per_day: int = 48
) -> list[tuple[Any, ...]]:
    """Generate sample business data using configuration."""
    service = "service-mean-time"
    config = BUSINESS_SERVICES[service]
    data = []
    current_date = start_date.replace(hour=0, minute=0, second=0, microsecond=0)
    end_date_normalized = end_date.replace(hour=23, minute=59, second=59, microsecond=999999)

    while current_date <= end_date_normalized:
        for _ in range(records_per_day):
            hour = random.randint(0, 23)
            minute = random.randint(0, 59)
            timestamp = current_date.replace(hour=hour, minute=minute, second=0, microsecond=0)
            
            roi_number = random.randint(100, 9999)
            rand_val = random.random()
            if rand_val < 0.2:
                roi_name = f"Teller {roi_number} SMT"
            elif rand_val < 0.4:
                roi_name = f"Customer Service {roi_number} SMT"
            else:
                prefix = random.choice(config["roi_prefixes"])
                suffix = random.choice(config["roi_suffixes"])
                roi_name = f"{prefix} {roi_number} {suffix}"

            source_id = random.randint(0, 50)
            branch_id = random.choice(BRANCH_IDS)
            tin_offset_ms = random.randint(10000, 300000)
            tin = timestamp - timedelta(seconds=tin_offset_ms / 1000.0)
            tout = tin + timedelta(seconds=157)
            seconds = 157

            data.append((service, timestamp, tin, tout, seconds, roi_name, source_id, branch_id))
        
        current_date += timedelta(days=1)

    return data


def generate_operations_data(
    start_date: datetime, end_date: datetime, records_per_day: int = 96
) -> list[tuple[Any, ...]]:
    """Generate sample operations data using configuration."""
    service = "in-out-count"
    data = []
    current_date = start_date.replace(hour=0, minute=0, second=0, microsecond=0)
    end_date_normalized = end_date.replace(hour=23, minute=59, second=59, microsecond=999999)

    while current_date <= end_date_normalized:
        for _ in range(records_per_day):
            hour = random.randint(0, 23)
            minute = random.randint(0, 59)
            timestamp = current_date.replace(hour=hour, minute=minute, second=0, microsecond=0)

            action = random.choice(OPERATIONS_ACTIONS)
            gender = random.choice(GENDERS)
            age_group = random.choice(AGE_GROUPS)
            source_id = random.randint(0, 50)
            branch_id = random.choice(BRANCH_IDS)

            data.append((service, action, gender, age_group, timestamp, source_id, branch_id))
        
        current_date += timedelta(days=1)

    return data


def filter_null_data(data: list[tuple[Any, ...]]) -> list[tuple[Any, ...]]:
    """Filter out any rows containing None/null values or empty strings."""
    filtered = []
    for row in data:
        # Check for None values
        if any(value is None for value in row):
            print(f"Warning: Filtered out row with null values: {row}")
            continue
        # Check for empty strings in text fields
        if any(isinstance(value, str) and value.strip() == "" for value in row):
            print(f"Warning: Filtered out row with empty string values: {row}")
            continue
        filtered.append(row)
    return filtered


def clear_tables(conn: psycopg2.extensions.connection) -> None:
    """Clear all existing data from tables."""
    print("\nClearing existing data from tables...")
    with conn.cursor() as cur:
        for table in ["alarms", "business", "operations"]:
            cur.execute(f"DELETE FROM {table}")
            deleted = cur.rowcount
            print(f"✓ Cleared {deleted:,} rows from {table}")
    conn.commit()


def seed_data(conn: psycopg2.extensions.connection, days: int = 730) -> None:
    """Seed all tables with sample data.
    
    Default to 730 days (2 years) to cover query date range from 2023-12-01 to 2025-12-07.
    """
    end_date = datetime.now()
    # Ensure we cover at least from 2023-12-01
    query_start = datetime(2023, 12, 1)
    start_date = min(end_date - timedelta(days=days), query_start)

    print(f"\nGenerating sample data from {start_date.date()} to {end_date.date()}...")

    # Clear existing data first
    clear_tables(conn)

    # Generate business/operations pairs for JOIN compatibility
    print("\nGenerating business/operations pairs for JOIN compatibility...")
    teller_pairs_b, teller_pairs_o = generate_business_operations_pairs(
        start_date, end_date, service="service-mean-time", employee_type="Teller", records_per_day=20
    )
    cs_pairs_b, cs_pairs_o = generate_business_operations_pairs(
        start_date, end_date, service="service-mean-time", employee_type="Customer Service", records_per_day=20
    )
    
    # Generate employee-performance data with wider time ranges
    print("\nGenerating employee-performance data...")
    teller_emp_b, teller_emp_o = generate_employee_performance_data(
        start_date, end_date, employee_type="Teller", min_hours=1.5, max_hours=12.0
    )
    cs_emp_b, cs_emp_o = generate_employee_performance_data(
        start_date, end_date, employee_type="Customer Service", min_hours=1.0, max_hours=12.0
    )
    
    # Generate SMT data with count range requirements (11-59 records)
    print("\nGenerating SMT data with count range requirements...")
    cs_smt_b, cs_smt_o = generate_smt_data_with_count_range(
        start_date, end_date, employee_type="Customer Service", min_count=11, max_count=59
    )
    
    # Filter all data
    all_business_pairs = filter_null_data(teller_pairs_b + cs_pairs_b)
    all_operations_pairs = filter_null_data(teller_pairs_o + cs_pairs_o)
    all_emp_business = filter_null_data(teller_emp_b + cs_emp_b)
    all_emp_operations = filter_null_data(teller_emp_o + cs_emp_o)
    all_smt_business = filter_null_data(cs_smt_b)
    all_smt_operations = filter_null_data(cs_smt_o)
    
    print(f"✓ Generated {len(all_business_pairs)} business/operations pairs")
    print(f"✓ Generated {len(all_emp_business)} employee-performance records")
    print(f"✓ Generated {len(all_smt_business)} SMT records with count range")

    # Seed alarms
    print("\nSeeding alarms table...")
    alarms_data = generate_alarms_data(start_date, end_date, alarms_per_day=50)
    alarms_data = filter_null_data(alarms_data)
    with conn.cursor() as cur:
        cur.executemany(
            """
            INSERT INTO alarms (service, tin, seconds, timestamp, roi_name, source_id, branch_id, video_path)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
            """,
            alarms_data,
        )
        conn.commit()
        print(f"✓ Inserted {len(alarms_data)} rows into alarms")

    # Seed business
    print("Seeding business table...")
    business_data = generate_business_data(start_date, end_date, records_per_day=48)
    business_data = filter_null_data(business_data)
    business_data.extend(all_business_pairs)
    business_data.extend(all_emp_business)
    business_data.extend(all_smt_business)
    with conn.cursor() as cur:
        cur.executemany(
            """
            INSERT INTO business (service, timestamp, tin, tout, seconds, roi_name, source_id, branch_id)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
            """,
            business_data,
        )
        conn.commit()
        print(f"✓ Inserted {len(business_data)} rows into business")

    # Seed operations
    print("Seeding operations table...")
    operations_data = generate_operations_data(start_date, end_date, records_per_day=96)
    operations_data = filter_null_data(operations_data)
    operations_data.extend(all_operations_pairs)
    operations_data.extend(all_emp_operations)
    operations_data.extend(all_smt_operations)
    with conn.cursor() as cur:
        cur.executemany(
            """
            INSERT INTO operations (service, action, gender, age_group, timestamp, source_id, branch_id)
            VALUES (%s, %s, %s, %s, %s, %s, %s)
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

