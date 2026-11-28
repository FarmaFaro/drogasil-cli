"""Read numbered entries from the consolidated ANVISA DCB workbook."""
import re
import xml.etree.ElementTree as ET
from zipfile import ZipFile


def entries(path):
    ns = '{http://schemas.openxmlformats.org/spreadsheetml/2006/main}'
    with ZipFile(path) as workbook:
        strings = [
            ''.join(text.text or '' for text in cell.iter(ns + 't'))
            for cell in ET.fromstring(workbook.read('xl/sharedStrings.xml'))
        ]
        sheet = ET.fromstring(workbook.read('xl/worksheets/sheet1.xml'))

    for row in sheet.iter(ns + 'row'):
        fields = {}
        for cell in row.iter(ns + 'c'):
            column = re.sub(r'\d+', '', cell.get('r'))
            value = cell.findtext(ns + 'v', '')
            if column in ('A', 'B', 'C') and value:
                fields[column] = strings[int(value)] if cell.get('t') == 's' else value
        if fields.get('A', '').strip().isdigit() and fields.get('B', '').strip():
            yield fields['A'].strip(), fields['B'].strip(), fields.get('C', '').strip()
