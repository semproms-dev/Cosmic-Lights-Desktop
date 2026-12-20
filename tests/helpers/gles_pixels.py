"""Render supplied GLSL ES 3 fragments to one pixel using headless EGL.

Uses Python's standard library and the system EGL/GLES libraries, with no npm
native dependencies. Unavailable platforms are reported explicitly to Vitest;
shader compilation, linking and rendering errors must fail the tests.
"""
import ctypes as ct
import ctypes.util
import json
import sys


def bind(library, name, result, arguments):
    function = getattr(library, name)
    function.restype = result
    function.argtypes = arguments
    return function


pointer, integer, unsigned = ct.c_void_p, ct.c_int, ct.c_uint


def require(value, message):
    if not value:
        raise RuntimeError(message)


def create_context():
    egl_path = ctypes.util.find_library('EGL')
    gles_path = ctypes.util.find_library('GLESv2')
    require(egl_path and gles_path, 'EGL/GLESv2 libraries are unavailable')
    egl, gl = ct.CDLL(egl_path), ct.CDLL(gles_path)
    address = bind(egl, 'eglGetProcAddress', pointer, [ct.c_char_p])(b'eglGetPlatformDisplayEXT')
    require(address, 'Surfaceless EGL is unavailable')
    get_display = ct.CFUNCTYPE(pointer, unsigned, pointer, ct.POINTER(integer))(address)
    display = get_display(0x31DD, None, None)  # EGL_PLATFORM_SURFACELESS_MESA
    major, minor = integer(), integer()
    require(bind(egl, 'eglInitialize', unsigned, [pointer, ct.POINTER(integer), ct.POINTER(integer)])(
        display, ct.byref(major), ct.byref(minor)), 'Cannot initialize headless EGL')
    require(bind(egl, 'eglBindAPI', unsigned, [unsigned])(0x30A0), 'Cannot bind OpenGL ES')
    # RGBA8 pbuffer, OpenGL ES 3.
    attributes = (integer * 13)(0x3033, 1, 0x3040, 0x40, 0x3024, 8, 0x3023, 8, 0x3022, 8, 0x3021, 8, 0x3038)
    config, count = pointer(), integer()
    selected = bind(egl, 'eglChooseConfig', unsigned,
                    [pointer, ct.POINTER(integer), ct.POINTER(pointer), integer, ct.POINTER(integer)])(
                        display, attributes, ct.byref(config), 1, ct.byref(count))
    require(selected and count.value, 'No OpenGL ES 3 RGBA8 configuration')
    surface = bind(egl, 'eglCreatePbufferSurface', pointer, [pointer, pointer, ct.POINTER(integer)])(
        display, config, (integer * 5)(0x3057, 1, 0x3056, 1, 0x3038))
    context = bind(egl, 'eglCreateContext', pointer, [pointer, pointer, pointer, ct.POINTER(integer)])(
        display, config, None, (integer * 3)(0x3098, 3, 0x3038))
    require(surface and context, 'Cannot create OpenGL ES 3 context')
    require(bind(egl, 'eglMakeCurrent', unsigned, [pointer, pointer, pointer, pointer])(
        display, surface, surface, context), 'Cannot activate OpenGL ES 3 context')
    return egl, gl, display, surface, context


def compile_shader(gl, kind, text):
    shader = bind(gl, 'glCreateShader', unsigned, [unsigned])(kind)
    source = ct.c_char_p(text.encode())
    bind(gl, 'glShaderSource', None, [unsigned, integer, ct.POINTER(ct.c_char_p), ct.POINTER(integer)])(
        shader, 1, ct.byref(source), None)
    bind(gl, 'glCompileShader', None, [unsigned])(shader)
    success = integer()
    bind(gl, 'glGetShaderiv', None, [unsigned, unsigned, ct.POINTER(integer)])(shader, 0x8B81, ct.byref(success))
    if not success.value:
        log = ct.create_string_buffer(8192)
        bind(gl, 'glGetShaderInfoLog', None, [unsigned, integer, ct.POINTER(integer), pointer])(shader, 8192, None, log)
        raise RuntimeError(log.value.decode())
    return shader


def render_pixels(gl, vertex, fragment_source, samples):
    fragment = compile_shader(gl, 0x8B30, fragment_source)
    program = bind(gl, 'glCreateProgram', unsigned, [])()
    attach = bind(gl, 'glAttachShader', None, [unsigned, unsigned])
    attach(program, vertex)
    attach(program, fragment)
    bind(gl, 'glLinkProgram', None, [unsigned])(program)
    success = integer()
    bind(gl, 'glGetProgramiv', None, [unsigned, unsigned, ct.POINTER(integer)])(program, 0x8B82, ct.byref(success))
    if not success.value:
        log = ct.create_string_buffer(8192)
        bind(gl, 'glGetProgramInfoLog', None, [unsigned, integer, ct.POINTER(integer), pointer])(program, 8192, None, log)
        raise RuntimeError(log.value.decode())
    bind(gl, 'glUseProgram', None, [unsigned])(program)
    bind(gl, 'glViewport', None, [integer, integer, integer, integer])(0, 0, 1, 1)
    bind(gl, 'glDisable', None, [unsigned])(0x0BD0)  # GL_DITHER: stable RGBA8 rounding
    pixels = []
    for sample in samples:
        for name, values in sample.items():
            location = bind(gl, 'glGetUniformLocation', integer, [unsigned, ct.c_char_p])(program, name.encode())
            require(location >= 0, f'Uniform {name} is missing')
            if len(values) == 1:
                bind(gl, 'glUniform1f', None, [integer, ct.c_float])(location, values[0])
            else:
                data = (ct.c_float * len(values))(*values)
                bind(gl, 'glUniform3fv', None, [integer, integer, ct.POINTER(ct.c_float)])(
                    location, len(values) // 3, data)
        bind(gl, 'glDrawArrays', None, [unsigned, integer, integer])(4, 0, 3)
        pixel = (ct.c_ubyte * 4)()
        bind(gl, 'glReadPixels', None, [integer, integer, integer, integer, unsigned, unsigned, pointer])(
            0, 0, 1, 1, 0x1908, 0x1401, pixel)
        require(bind(gl, 'glGetError', unsigned, [])() == 0, 'OpenGL ES rendering failed')
        pixels.append(list(pixel))
    bind(gl, 'glDeleteProgram', None, [unsigned])(program)
    bind(gl, 'glDeleteShader', None, [unsigned])(fragment)
    return pixels


try:
    egl, gl, display, surface, context = create_context()
except (OSError, RuntimeError) as error:
    print(json.dumps({'unavailable': str(error)}))
    sys.exit(0)

try:
    vertex = compile_shader(gl, 0x8B31, '''#version 300 es
void main() {
    vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
    gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}''')
    with open(sys.argv[1], encoding='utf-8') as request_file:
        request = json.load(request_file)
    print(json.dumps({'pixels': render_pixels(gl, vertex, request['fragment'], request['samples'])}))
finally:
    bind(egl, 'eglMakeCurrent', unsigned, [pointer, pointer, pointer, pointer])(display, None, None, None)
    bind(egl, 'eglDestroyContext', unsigned, [pointer, pointer])(display, context)
    bind(egl, 'eglDestroySurface', unsigned, [pointer, pointer])(display, surface)
    bind(egl, 'eglTerminate', unsigned, [pointer])(display)
