# Makes photo.jpg, photo.png and photo.webp beside it: one small picture, encoded by Pillow (13.1, `python3 make.py`), that
# carries what a phone and a photo editor add. The place is a made-up visit to the Eiffel Tower; every text says HIDDEN.
# Each also has what it needs to look right: a colour profile and the rotation "turn it 90 degrees" (6).
import struct
from pathlib import Path
from PIL import Image, ImageCms, PngImagePlugin

here = Path(__file__).parent
im = Image.new('RGB', (48, 32), (30, 120, 220))
im.paste((220, 40, 40), (0, 0, 24, 16))
im.paste((250, 210, 40), (24, 16, 48, 32))
icc = ImageCms.ImageCmsProfile(ImageCms.createProfile('sRGB')).tobytes()
icc = icc.replace('built-in'.encode('utf-16-be'), 'HIDDEN-S'.encode('utf-16-be'))  # a screen's name, say
exif = Image.Exif()
exif[0x010F] = 'HIDDEN-MAKER'
exif[0x0112] = 6
exif[0x0132] = '2026:12:24 18:00:00'
exif.get_ifd(0x8825).update({1: 'N', 2: (48.0, 51.0, 29.61234), 3: 'E', 4: (2.0, 17.0, 40.24), 29: '2026:12:24'})
xmp = b'<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:exif="http://ns.adobe.com/exif/1.0/" exif:GPSLatitude="48,51.49N HIDDEN-XMP"/></rdf:RDF></x:xmpmeta>'

# JPEG: EXIF, XMP, a comment, IPTC (Photoshop's segment), a vendor's segment, and bytes after the picture's end.
im.save(here / 'photo.jpg', quality=85, exif=exif, xmp=xmp, comment=b'HIDDEN-COMMENT', icc_profile=icc)
segment = lambda marker, body: struct.pack('>BBH', 0xFF, marker, len(body) + 2) + body
iptc = b'\x1c\x02\x5a\x00\x0cHIDDEN-PARIS'
iptc = b'Photoshop 3.0\x008BIM\x04\x04\x00\x00' + struct.pack('>I', len(iptc)) + iptc + b'\x00' * (len(iptc) % 2)
b = (here / 'photo.jpg').read_bytes()
(here / 'photo.jpg').write_bytes(b[:2] + segment(0xED, iptc) + segment(0xE2, b'MPF\x00HIDDEN-SECOND') + b[2:] + b'HIDDEN-TAIL')

# PNG: eXIf, XMP in iTXt, tEXt, zTXt, tIME, a private chunk, and bytes after its end.
info = PngImagePlugin.PngInfo()
info.add_itxt('XML:com.adobe.xmp', xmp.decode())
info.add_text('Comment', 'HIDDEN-COMMENT')
info.add_text('Location', 'HIDDEN-PARIS', zip=True)
info.add(b'tIME', bytes([7, 234, 12, 24, 18, 0, 0]))
info.add(b'prVt', b'HIDDEN-PRIVATE')
im.save(here / 'photo.png', exif=exif, pnginfo=info, icc_profile=icc)
with open(here / 'photo.png', 'ab') as f: f.write(b'HIDDEN-TAIL')

# WebP: EXIF and XMP chunks, an unknown chunk inside the file, and bytes after its end.
im.save(here / 'photo.webp', quality=85, exif=exif, xmp=xmp, icc_profile=icc)
b = (here / 'photo.webp').read_bytes() + b'prVt' + struct.pack('<I', 14) + b'HIDDEN-PRIVATE'
(here / 'photo.webp').write_bytes(b[:4] + struct.pack('<I', len(b) - 8) + b[8:] + b'HIDDEN-TAIL')
