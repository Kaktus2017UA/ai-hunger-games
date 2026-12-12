"""Resizes generated art to web-sized JPGs. blender -b -P tools/convert_art.py -- <folder> <out>"""
import bpy, os, sys
src, out = sys.argv[sys.argv.index('--') + 1:][:2]
files = sorted((os.path.join(src, f) for f in os.listdir(src) if f.endswith('.png')), key=os.path.getmtime)
names = [('grass', 1024), ('dirt', 1024), ('rock', 1024), ('claude', 512), ('codex', 512), ('qwen', 512), ('keyart', 1600)]
s = bpy.context.scene.render.image_settings
s.file_format = 'JPEG'
s.quality = 86
bpy.context.scene.view_settings.view_transform = 'Standard'
for f, (n, w) in zip(files, names):
    im = bpy.data.images.load(f)
    print(n, tuple(im.size))
    im.scale(w, round(im.size[1] * w / im.size[0]))
    im.save_render(os.path.join(out, n + '.jpg'))
