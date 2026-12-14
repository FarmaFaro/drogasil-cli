import csv
from pathlib import Path
from subprocess import run
import sys
from tempfile import TemporaryDirectory
import unittest
import xml.etree.ElementTree as ET
from zipfile import ZipFile


class IngredientNamesTest(unittest.TestCase):
    def test_only_unique_exact_identities_become_search_names(self):
        rows = [
            ('1', 'um', '103-90-2'), ('2', 'dois', '57-27-2'), ('3', 'três', '57-27-2'),
            ('4', 'quatro', '50-48-6'), ('5', 'cinco', '576-11-4'), ('6', 'seis', '68-89-3'),
            ('7', 'sete', '657-24-9'), ('8', 'oito', '523-87-5'), ('9', 'nove', '103-90-3'),
        ]
        fda = [
            ('A', 'ONE', '103-90-2'), ('B', 'TWO', '57-27-2'),
            ('C', 'FOUR', '50-48-6'), ('D', 'FOUR VARIANT', '50-48-6'),
            ('E', 'SHARED', '68-89-3'), ('F', 'SHARED', '657-24-9'),
            ('G', 'UM', '523-87-5'), ('H', 'NINE', '103-90-3'),
        ]
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
            sheet = ET.Element('worksheet', xmlns=ns)
            strings = ET.Element('sst', xmlns=ns)
            for row_number, cells in enumerate(rows, 1):
                row = ET.SubElement(sheet, 'row')
                for col, value in zip('ABC', cells):
                    cell = ET.SubElement(row, 'c', r=f'{col}{row_number}', t='s')
                    ET.SubElement(cell, 'v').text = str(len(strings))
                    ET.SubElement(ET.SubElement(strings, 'si'), 't').text = value
            with ZipFile(root/'dcb.xlsx', 'w') as book:
                book.writestr('xl/worksheets/sheet1.xml', ET.tostring(sheet, encoding='utf-8'))
                book.writestr('xl/sharedStrings.xml', ET.tostring(strings, encoding='utf-8'))
            with ZipFile(root/'unii.zip', 'w') as archive:
                archive.writestr('UNII_Records_Test.txt', 'UNII\tDISPLAY_NAME\tRN\n' +
                                 '\n'.join('\t'.join(row) for row in fda))
            run([sys.executable, str(Path(__file__).resolve().parents[1]/'build-ingredient-names.py'),
                 root/'dcb.xlsx', root/'unii.zip', root/'names.tsv', '--spreadsheet', root/'names.csv'],
                check=True, capture_output=True)
            self.assertEqual((root/'names.tsv').read_text().splitlines()[1:], ['one\tum\t1\t103-90-2\tA'])
            with (root/'names.csv').open(encoding='utf-8-sig') as stream:
                exported = list(csv.reader(stream))[1:]
            self.assertEqual(len(exported), len(rows))
            self.assertEqual(exported[1][3:], ['', ''])
            self.assertEqual(exported[7][3:], ['um', 'G'])


if __name__ == '__main__':
    unittest.main()
