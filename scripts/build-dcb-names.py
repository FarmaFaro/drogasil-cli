"""Build the name vocabulary from ANVISA's July 2026 consolidated DCB XLSX."""
import argparse
from pathlib import Path
import unicodedata
from dcb_workbook import entries

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('workbook', type=Path)
parser.add_argument('output', type=Path)
args = parser.parse_args()
names = set()
records = 0
for _, denomination, _ in entries(args.workbook):
    records += 1
    name = unicodedata.normalize('NFD', denomination.lower())
    names.add(' '.join(''.join(c for c in name if not unicodedata.combining(c)).split()))
if not names:
    raise ValueError('No DCB identifiers and names in the first two columns')
args.output.write_text('\n'.join(sorted(names)) + '\n', encoding='utf-8')
print(f'{records} DCB records, {len(names)} distinct normalized names')
