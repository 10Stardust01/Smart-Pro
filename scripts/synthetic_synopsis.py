"""Small valid, passive synthetic PDF fixture; no external dependencies."""
def pdf_bytes(text='Synthetic SMART-PRO synopsis', pages=1):
    if not isinstance(pages,int) or pages<1:
        raise ValueError('At least one page required')
    safe=text.replace('\\','\\\\').replace('(','\\(').replace(')','\\)')
    stream=f'BT /F1 18 Tf 54 760 Td ({safe}) Tj ET'.encode('ascii')
    font=pages+3
    contents=pages+4
    kids=' '.join(f'{n} 0 R' for n in range(3,pages+3))
    objects=[b'<< /Type /Catalog /Pages 2 0 R >>',
             f'<< /Type /Pages /Kids [{kids}] /Count {pages} >>'.encode()]
    objects.extend(f'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 {font} 0 R >> >> /Contents {contents} 0 R >>'.encode() for _ in range(pages))
    objects.extend([b'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',b'<< /Length '+str(len(stream)).encode()+b' >>\nstream\n'+stream+b'\nendstream'])
    data=bytearray(b'%PDF-1.4\n'); offsets=[0]
    for number,obj in enumerate(objects,1):
        offsets.append(len(data)); data.extend(f'{number} 0 obj\n'.encode()+obj+b'\nendobj\n')
    start=len(data);data.extend(f'xref\n0 {len(objects)+1}\n0000000000 65535 f \n'.encode())
    for offset in offsets[1:]: data.extend(f'{offset:010d} 00000 n \n'.encode())
    data.extend(f'trailer\n<< /Size {len(objects)+1} /Root 1 0 R >>\nstartxref\n{start}\n%%EOF\n'.encode())
    return bytes(data)
