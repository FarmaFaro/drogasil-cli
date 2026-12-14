"""Join the FDA UNII display name to a single ANVISA DCB by exact CAS number."""
import argparse
from collections import defaultdict
import csv
from io import TextIOWrapper
from pathlib import Path
import re
import unicodedata
from zipfile import ZipFile

from dcb_workbook import entries


def fold(value):
    text = unicodedata.normalize('NFD', value.lower())
    return ' '.join(''.join(c for c in text if not unicodedata.combining(c)).split())


def valid_cas(value):
    if not re.fullmatch(r'[1-9][0-9]{1,6}-[0-9]{2}-[0-9]', value):
        return False
    digits = value.replace('-', '')
    return sum(i * int(c) for i, c in enumerate(digits[-2::-1], 1)) % 10 == int(digits[-1])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('workbook', type=Path)
    parser.add_argument('unii_records_zip', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--spreadsheet', type=Path)
    args = parser.parse_args()
    rows = list(entries(args.workbook))
    dcbs = defaultdict(set)
    for number, name, cas in rows:
        if valid_cas(cas):
            dcbs[cas].add((number, fold(name)))

    by_cas, by_name = defaultdict(set), defaultdict(set)
    with ZipFile(args.unii_records_zip) as archive:
        filename, = (n for n in archive.namelist() if re.fullmatch(r'UNII_Records_\w+\.txt', n))
        with archive.open(filename) as stream:
            for row in csv.DictReader(TextIOWrapper(stream, encoding='utf-8-sig'), delimiter='\t'):
                cas, unii, english = row['RN'].strip(), row['UNII'], fold(row['DISPLAY_NAME'])
                if not english:
                    continue
                by_name[english].add(unii)
                if cas in dcbs:
                    by_cas[cas].add((unii, english))

    translations, matched = [], {}
    official = {fold(name) for _, name, _ in rows}
    for cas, sources in by_cas.items():
        if len(sources) != 1 or len(dcbs[cas]) != 1:
            continue
        unii, english = next(iter(sources))
        if len(by_name[english]) != 1:
            continue
        number, name = next(iter(dcbs[cas]))
        matched[number] = (english, unii)
        if english not in official:
            translations.append((english, name, number, cas, unii))
    header = ('fda_name', 'dcb_name', 'dcb_id', 'cas', 'unii')
    args.output.write_text(''.join('\t'.join(row) + '\n' for row in [header, *sorted(translations)]),
                           encoding='utf-8')
    if args.spreadsheet:
        with args.spreadsheet.open('w', encoding='utf-8-sig', newline='') as stream:
            writer = csv.writer(stream)
            writer.writerow(('Nº DCB', 'Denominação brasileira', 'Nº CAS', 'Nome FDA', 'UNII'))
            for number, name, cas in rows:
                writer.writerow((number, name, cas, *matched.get(number, ('', ''))))
    print(f'{len(rows)} DCB rows; {len(matched)} unique FDA matches; {len(translations)} additional searchable names')


if __name__ == '__main__':
    main()
