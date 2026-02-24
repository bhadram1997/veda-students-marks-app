import pandas as pd
from datetime import datetime, timedelta
import re
import traceback

# Category mapping based on EventID
CATEGORY_MAPPING = {
    1: 1,
    2: 2,
    3: 5,
    4: 7,
    5: None,  # Use None for NULL
    6: 6,
    8: 3
}

# Function to convert Excel serial date to Python datetime.date or datetime.datetime
def excel_serial_to_date(serial, is_timestamp=False):
    if pd.isna(serial) or not isinstance(serial, (int, float)):
        return None
    try:
        # Excel serial date starts from 1900-01-01, base is 1899-12-30 for leap year bug
        base_date = datetime(1899, 12, 30)
        delta = timedelta(days=int(serial))
        dt = base_date + delta
        if is_timestamp:
            fractional = serial - int(serial)
            seconds_in_day = 86400
            time_delta = timedelta(seconds=fractional * seconds_in_day)
            dt += time_delta
            return dt.strftime('%Y-%m-%d %H:%M:%S')
        else:
            return dt.strftime('%Y-%m-%d')
    except:
        return None

# Function to clean and normalize strings
def normalize_string(s):
    if pd.isna(s):
        return None
    s = str(s).strip()
    # Remove trailing backslashes and invalid characters
    s = re.sub(r'\\+$', '', s)  # Remove trailing backslashes
    # Normalize common misspellings
    s = re.sub(r'(?i)aapastambha', 'Apasthambam', s)
    s = re.sub(r'(?i)sri vatsasa', 'Srivatsasa', s)
    return s

# Function to generate SQL value string with proper escaping
def sql_value(val):
    if val is None or pd.isna(val):
        return 'NULL'
    if isinstance(val, (int, float)):
        return str(val)
    # Escape single quotes and remove invalid characters
    val = str(val).replace("'", "''").replace('\\', '')
    return f"'{val}'"

# Function to safely convert to int
def safe_int(val):
    if pd.isna(val):
        return None
    try:
        return int(float(str(val)))
    except ValueError:
        return None

# Generate INSERT IGNORE for students table with error logging and reconciliation
def generate_students_inserts():
    # Load the Excel file
    df = pd.read_excel('students.xlsx', sheet_name='Sheet1')
    
    # Find the correct column for UniversityID
    possible_id_columns = ['UniversityID', 'StudentID', 'universityid', 'studentid', 'ID']
    university_id_col = None
    for col in possible_id_columns:
        if col in df.columns:
            university_id_col = col
            break
    
    if university_id_col is None:
        raise KeyError("No valid column found for UniversityID (tried: UniversityID, StudentID, universityid, studentid, ID)")
    
    # Initialize lists for INSERTs, errors, and reconciliation
    inserts = []
    error_log = []
    reconciliation_data = []
    
    # Deduplicate by UniversityID, keep first
    unique_students = df.drop_duplicates(subset=[university_id_col], keep='first')
    
    for index, row in unique_students.iterrows():
        # Initialize reconciliation entry
        recon_entry = {
            'UniversityID': str(row[university_id_col]) if not pd.isna(row[university_id_col]) else None,
            'InsertQuery': '',
            'InsertExists': 'No'
        }
        
        try:
            # Validate UniversityID
            if pd.isna(row[university_id_col]):
                raise ValueError("Missing UniversityID")
            
            vidhyarthi_sankhya = str(row[university_id_col])
            
            # Map fields with flexible column names
            veda_id = safe_int(row.get('VedaID', None))
            sakha_id = safe_int(row.get('ShakhaID', None))
            pathasala_id = safe_int(row.get('PathasalaID', None))
            
            dob = excel_serial_to_date(row.get('DateOfBirth', None))
            
            gotram = normalize_string(row.get('Gotram', None))
            sutram = normalize_string(row.get('Sutram', None))
            
            father_name = normalize_string(row.get('FatherName', None))
            guruvu_name = normalize_string(row.get('GururvuName', None))
            
            # Address combine
            address_parts = [str(row.get('Address', '')).strip() if not pd.isna(row.get('Address', None)) else '',
                             str(row.get('Address1', '')).strip() if not pd.isna(row.get('Address1', None)) else '']
            address = ', '.join([p for p in address_parts if p]) or None
            address = normalize_string(address)
            
            pincode = normalize_string(row.get('PinCode', None))
            city = normalize_string(row.get('City', None))
            state = normalize_string(row.get('State', None))
            
            cell_no = row.get('CellNo', None) if not pd.isna(row.get('CellNo', None)) else row.get('PhoneNo', None) if not pd.isna(row.get('PhoneNo', None)) else None
            cell_no = normalize_string(cell_no)
            
            event_id = safe_int(row.get('StudentEventID', row.get('EventID', None)))
            category_id = CATEGORY_MAPPING.get(event_id, None)
            
            student_image_path = normalize_string(row.get('StudentImagePath', None))
            
            first_submitted = excel_serial_to_date(row.get('StudentFirstSubmitted', row.get('FirstSubmitted', None)), is_timestamp=True)
            last_updated = excel_serial_to_date(row.get('StudentLastUpdated', row.get('LastUpdated', None)), is_timestamp=True)
            
            name_english = normalize_string(row.get('StudentName', None))
            name_telugu = None
            name_sanskrit = None
            aadhar_number = None
            
            # Generate INSERT query
            insert = f"""INSERT IGNORE INTO students (
                id, name_english, name_telugu, name_sanskrit, aadhar_number, vidhyarthi_sankhya, veda_id, sakha_id, pathasala_id,
                date_of_birth, gotram, sutram, father_name, guruvu_name, address, pincode, city, state, cell_no, category_id,
                StudentImagePath, FirstSubmitted, LastUpdated
            ) VALUES (
                NULL, {sql_value(name_english)}, {sql_value(name_telugu)}, {sql_value(name_sanskrit)}, {sql_value(aadhar_number)},
                {sql_value(vidhyarthi_sankhya)}, {sql_value(veda_id)}, {sql_value(sakha_id)}, {sql_value(pathasala_id)},
                {sql_value(dob)}, {sql_value(gotram)}, {sql_value(sutram)}, {sql_value(father_name)}, {sql_value(guruvu_name)},
                {sql_value(address)}, {sql_value(pincode)}, {sql_value(city)}, {sql_value(state)}, {sql_value(cell_no)},
                {sql_value(category_id)}, {sql_value(student_image_path)}, {sql_value(first_submitted)}, {sql_value(last_updated)}
            );"""
            
            # Add to INSERTs list
            inserts.append(insert)
            
            # Update reconciliation entry
            recon_entry['InsertQuery'] = insert.replace('\n', ' ').strip()
            recon_entry['InsertExists'] = 'Yes'
        
        except Exception as e:
            # Log error details
            error_log.append({
                'RowIndex': index,
                'UniversityID': str(row[university_id_col]) if not pd.isna(row[university_id_col]) else None,
                'StudentName': str(row.get('StudentName', None)) if not pd.isna(row.get('StudentName', None)) else None,
                'ErrorMessage': str(e),
                'StackTrace': traceback.format_exc(),
                'RecordData': str(dict(row))
            })
        
        reconciliation_data.append(recon_entry)
    
    # Write INSERT statements to file
    with open('insert_students.sql', 'w', encoding='utf-8') as f:
        f.write('\n'.join(inserts))
    print(f"Students INSERT IGNORE statements saved to 'insert_students.sql' ({len(inserts)} records)")
    
    # Create error log DataFrame
    error_df = pd.DataFrame(error_log, columns=['RowIndex', 'UniversityID', 'StudentName', 'ErrorMessage', 'StackTrace', 'RecordData'])
    error_df.to_csv('student_errors.csv', index=False, encoding='utf-8')
    print(f"Error log saved to 'student_errors.csv' ({len(error_log)} records)")
    
    # Create reconciliation DataFrame
    recon_df = pd.DataFrame(reconciliation_data, columns=['UniversityID', 'InsertQuery', 'InsertExists'])
    recon_df.to_csv('student_reconciliation.csv', index=False, encoding='utf-8')
    print(f"Reconciliation report saved to 'student_reconciliation.csv' ({len(reconciliation_data)} records)")

# Execute the function
generate_students_inserts()