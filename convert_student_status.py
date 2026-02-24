import pandas as pd
import re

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

# Generate INSERT IGNORE for student_status table and reconcile with source
def generate_student_status_inserts_with_reconciliation():
    # Load the FactStudentTransactions Excel file
    transactions_df = pd.read_excel('FactStudentTransactions.xlsx', sheet_name='Sheet1')
    
    # Initialize lists for INSERTs and reconciliation
    inserts = []
    reconciliation_data = []
    
    for _, row in transactions_df.iterrows():
        student_id = str(row['StudentID']) if not pd.isna(row['StudentID']) else None
        event_id = safe_int(row['EventAreaID'])
        
        # Initialize reconciliation entry
        recon_entry = {
            'StudentID': student_id,
            'EventAreaID': event_id,
            'InsertQuery': '',
            'InsertExists': 'No'
        }
        
        # Skip if StudentID or EventAreaID is missing
        if student_id is None or event_id is None:
            reconciliation_data.append(recon_entry)
            continue
        
        # Map IsAttended to attandance_status
        is_attended = str(row['IsAttended']).strip().lower() if not pd.isna(row['IsAttended']) else ''
        attandance_status = 'Present' if is_attended == 'yes' else 'Absent' if is_attended == 'no' else 'Present'
        
        # Defaults for other fields
        applied_exam_type_id = None
        exam_status = 'Not Completed'
        is_patta = 'No'
        old_count = 0
        new_count = 0
        visesham_count = 0
        old_amount = 0
        new_amount = 0
        visesham_amount = 0
        padam_old_count = 0
        padam_new_count = 0
        padam_visesham_count = 0
        padam_old_amount = 0
        padam_new_amount = 0
        padam_visesham_amount = 0
        ta = 0
        miscellaneous = 0
        patta_amount = 0
        patta_visesham = 0
        total = 0
        round_off = 0
        final_amount = 0
        final_status = None
        created_at = 'CURRENT_TIMESTAMP'
        updated_at = 'CURRENT_TIMESTAMP'
        
        # Generate INSERT query
        insert = f"""INSERT IGNORE INTO student_status (
            id, event_id, student_id, applied_exam_type_id, exam_status, attandance_status, is_patta,
            old_count, new_count, visesham_count, old_amount, new_amount, visesham_amount,
            padam_old_count, padam_new_count, padam_visesham_count, padam_old_amount, padam_new_amount, padam_visesham_amount,
            ta, miscellaneous, patta_amount, patta_visesham, total, round_off, final_amount, final_status,
            created_at, updated_at
        ) VALUES (
            NULL, {sql_value(event_id)}, {sql_value(student_id)}, {sql_value(applied_exam_type_id)}, '{exam_status}',
            '{attandance_status}', '{is_patta}', {old_count}, {new_count}, {visesham_count}, {old_amount},
            {new_amount}, {visesham_amount}, {padam_old_count}, {padam_new_count}, {padam_visesham_count},
            {padam_old_amount}, {padam_new_amount}, {padam_visesham_amount}, {ta}, {miscellaneous},
            {patta_amount}, {patta_visesham}, {total}, {round_off}, {final_amount}, {sql_value(final_status)},
            {created_at}, {updated_at}
        );"""
        
        # Add to INSERTs list
        inserts.append(insert)
        
        # Update reconciliation entry
        recon_entry['InsertQuery'] = insert.replace('\n', ' ').strip()
        recon_entry['InsertExists'] = 'Yes'
        reconciliation_data.append(recon_entry)
    
    # Write INSERT statements to file
    with open('insert_student_status.sql', 'w', encoding='utf-8') as f:
        f.write('\n'.join(inserts))
    print("Student Status INSERT IGNORE statements saved to 'insert_student_status.sql'")
    
    # Create reconciliation DataFrame
    recon_df = pd.DataFrame(reconciliation_data, columns=['StudentID', 'EventAreaID', 'InsertQuery', 'InsertExists'])
    
    # Save reconciliation to CSV
    recon_df.to_csv('student_status_reconciliation.csv', index=False, encoding='utf-8')
    print("Reconciliation report saved to 'student_status_reconciliation.csv'")

# Execute the function
generate_student_status_inserts_with_reconciliation()