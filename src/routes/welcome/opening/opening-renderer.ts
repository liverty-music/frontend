import type { BrandLight } from './opening-colors'
import type { OpeningFilm, WaitingFilm } from './opening-film'
import {
	filmFill,
	type FrameOptions,
	type OpeningFrame,
	openingFrame,
	type PlacedLetter,
} from './opening-films'
import { GlyphPainter, type GlyphSheet } from './opening-glyphs'
import { pictureRatio } from './opening-resolution'
import { layOutStage, type Stage } from './opening-stage'
import type { WaitingPicture } from './opening-waiting'
import bleed from './shaders/bleed.glsl?raw'
import common from './shaders/common.glsl?raw'
import glyphVertex from './shaders/glyph-vertex.glsl?raw'
import glyph from './shaders/glyph.glsl?raw'
import post from './shaders/post.glsl?raw'
import quadVertex from './shaders/quad-vertex.glsl?raw'
import record from './shaders/record.glsl?raw'
import sceneBeam from './shaders/scene-beam.glsl?raw'
import sceneCross from './shaders/scene-cross.glsl?raw'
import sceneHorizon from './shaders/scene-horizon.glsl?raw'
import sceneMain from './shaders/scene-main.glsl?raw'
import sceneScratch from './shaders/scene-scratch.glsl?raw'
import sceneSignal from './shaders/scene-signal.glsl?raw'
import sceneWarp from './shaders/scene-warp.glsl?raw'
import waitingBeam from './shaders/waiting-beam.glsl?raw'
import waitingSignal from './shaders/waiting-signal.glsl?raw'
import waiting from './shaders/waiting.glsl?raw'

const scene = (...parts: string[]): string =>
	[common, bleed, ...parts, sceneMain].join('\n')

const SCENES: Readonly<Record<OpeningFilm, string>> = {
	horizon: scene(record, sceneHorizon),
	scratch: scene(record, sceneScratch),
	beam: scene(record, sceneBeam),
	signal: scene(sceneSignal),
	cross: scene(sceneCross),
	warp: scene(sceneWarp),
}

/** The pictures that wait for the visitor's tap. */
const WAITING: Readonly<Record<WaitingFilm, string>> = {
	beam: scene(record, waiting, waitingBeam),
	signal: scene(waiting, waitingSignal),
}

const FIELD_KINDS = { line: 0, circle: 1, rays: 2 } as const

/** The word buffer's unit and the picture's unit. */
const UNIT_0 = 0
const UNIT_1 = 1

type Value = number | readonly number[]
type Values = Readonly<Record<string, Value>>

interface Program {
	readonly program: WebGLProgram
	readonly shaders: readonly WebGLShader[]
	/** Known once the program has linked. */
	uniforms: ReadonlyMap<string, WebGLUniformLocation> | null
}

interface Buffer {
	readonly texture: WebGLTexture
	readonly framebuffer: WebGLFramebuffer
}

/** What a picture takes besides the film and its time. */
export interface DrawOptions extends FrameOptions {
	/** The pointer over the opening, -1 to 1 in both directions. */
	readonly pointer?: readonly [x: number, y: number]
}

/**
 * Draws the pictures of the opening films with WebGL2. A picture takes three
 * passes: the words as distance fields into one buffer, one channel per word;
 * the scene of the film; and the post pass (bloom, bleed, tone). The same film,
 * time and size always give the same picture.
 */
export class OpeningRenderer {
	private readonly gl: WebGL2RenderingContext
	private readonly painter = new GlyphPainter()
	private readonly parallelCompile: { COMPLETION_STATUS_KHR: number } | null
	private readonly programs = new Map<string, Program>()
	private readonly glyphs = new Map<string, WebGLTexture>()
	private sheet: { stretch: number; sheet: GlyphSheet } | null = null
	private words: Buffer | null = null
	private picture: Buffer | null = null
	private stage: Stage | null = null
	private ratio = 1

	constructor(
		private readonly canvas: HTMLCanvasElement,
		private readonly light: BrandLight,
	) {
		const gl = canvas.getContext('webgl2', {
			alpha: false,
			antialias: false,
			powerPreference: 'high-performance',
			// Without a graphics processor the browser draws on the processor, which
			// takes a second for a picture and stalls the whole page meanwhile.
			failIfMajorPerformanceCaveat: true,
		})
		if (!gl) throw new Error('WebGL2 is unavailable')
		if (drawsInSoftware(gl)) throw new Error('WebGL2 is drawn in software')
		if (
			!gl.getExtension('EXT_color_buffer_float') &&
			!gl.getExtension('EXT_color_buffer_half_float')
		) {
			throw new Error('WebGL2 cannot draw into float textures')
		}
		this.gl = gl
		this.parallelCompile = gl.getExtension('KHR_parallel_shader_compile')
		gl.bindVertexArray(gl.createVertexArray())
	}

	/** Starts the browser compiling the film's shader, without waiting for it. */
	public compile(film: OpeningFilm): void {
		this.program(`scene-${film}`, quadVertex, SCENES[film])
		this.program('glyph', glyphVertex, `${common}\n${glyph}`)
		this.program('post', quadVertex, `${common}\n${post}`)
	}

	/** Resolves once the film can be drawn without a wait. */
	public async ready(film: OpeningFilm): Promise<void> {
		this.compile(film)
		await this.compiled([`scene-${film}`, 'glyph', 'post'])
	}

	/** Resolves once the waiting picture can be drawn; its film compiles on. */
	public async waitingReady(film: WaitingFilm): Promise<void> {
		this.program(`waiting-${film}`, quadVertex, WAITING[film])
		this.compile(film)
		await this.compiled([`waiting-${film}`, 'post'])
	}

	private async compiled(names: readonly string[]): Promise<void> {
		const { gl, parallelCompile } = this
		if (!parallelCompile) return
		for (const name of names) {
			const { program } = this.programs.get(name)!
			while (
				!gl.isContextLost() &&
				!gl.getProgramParameter(program, parallelCompile.COMPLETION_STATUS_KHR)
			) {
				await new Promise((resolve) => setTimeout(resolve, 16))
			}
		}
	}

	/**
	 * Lays the film's letters out for a picture of this size, in CSS pixels, and
	 * makes the buffers for it, at `scale` of the full resolution. Returns where
	 * the letters stand.
	 */
	public resize(
		film: OpeningFilm,
		width: number,
		height: number,
		scale: number,
		devicePixelRatio = window.devicePixelRatio,
	): Stage {
		const { gl, canvas } = this
		const stage = layOutStage(width, height, filmFill(film), this.painter)
		this.stage = stage
		this.uploadGlyphs(stage.stretch)
		this.ratio = pictureRatio(width, height, devicePixelRatio, scale)
		canvas.width = Math.round(width * this.ratio)
		canvas.height = Math.round(height * this.ratio)
		for (const buffer of [this.words, this.picture]) {
			if (!buffer) continue
			gl.deleteTexture(buffer.texture)
			gl.deleteFramebuffer(buffer.framebuffer)
		}
		this.words = this.buffer(false)
		this.picture = this.buffer(true)
		return stage
	}

	/** Draws the film's picture at `time` seconds. */
	public draw(
		film: OpeningFilm,
		time: number,
		{ pointer = [0, 0], ...options }: DrawOptions = {},
	): void {
		const { stage, words } = this
		if (!stage || !words) {
			throw new Error('The opening has no size yet')
		}
		const frame = openingFrame(film, time, stage, options)
		const values = this.filmValues(frame, stage, options, pointer)

		this.drawWords(frame, stage, words, values)

		this.bind(UNIT_0, words.texture)
		this.compose(
			this.program(`scene-${film}`, quadVertex, SCENES[film]),
			values,
		)
	}

	/**
	 * Draws the picture that waits for the tap; with `over`, as light added to
	 * the picture that is on the screen.
	 */
	public drawWaiting(
		film: WaitingFilm,
		waitingPicture: WaitingPicture,
		over: boolean,
	): void {
		const { gl, stage } = this
		if (!stage) throw new Error('The opening has no size yet')
		const program = this.program(`waiting-${film}`, quadVertex, WAITING[film])
		if (over) {
			gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_COLOR)
		}
		this.compose(program, this.waitingValues(waitingPicture, stage), over)
	}

	/** Draws a scene into the picture buffer, and from there on the screen. */
	private compose(program: Program, values: Values, over = false): void {
		const { gl, picture } = this
		if (!picture) throw new Error('The opening has no size yet')
		this.bind(UNIT_1, null)
		this.target(picture)
		this.use(program, values)
		gl.drawArrays(gl.TRIANGLES, 0, 3)

		this.bind(UNIT_1, picture.texture)
		gl.generateMipmap(gl.TEXTURE_2D)
		this.target(null)
		this.use(this.program('post', quadVertex, `${common}\n${post}`), values)
		if (over) gl.enable(gl.BLEND)
		gl.drawArrays(gl.TRIANGLES, 0, 3)
		gl.disable(gl.BLEND)
	}

	public get contextLost(): boolean {
		return this.gl.isContextLost()
	}

	/** Waits until the graphics processor has drawn, so the clock starts after it. */
	public finish(): void {
		this.gl.finish()
	}

	/** Gives the context back; a browser keeps only a few of them. */
	public dispose(): void {
		this.gl.getExtension('WEBGL_lose_context')?.loseContext()
	}

	/** What every scene and the post pass take. */
	private sharedValues(stage: Stage): Values {
		return {
			uSize: [stage.width, stage.height],
			uPixelRatio: this.ratio,
			uCap: stage.livertyHeight,
			uFar: farthest(stage),
			uNameBox: [stage.left, stage.top, stage.right, stage.bottom],
			uMagenta: this.light.magenta,
			uLime: this.light.lime,
			uBlue: this.light.blue,
			uPicture: UNIT_1,
		}
	}

	private waitingValues(
		{ time, tap, finger, press, beat, spin, bleed }: WaitingPicture,
		stage: Stage,
	): Values {
		return {
			...this.sharedValues(stage),
			uTime: time,
			uHitTime: 0,
			uBleed: bleed,
			uBleedField: [
				stage.width / 2,
				(stage.top + stage.bottom) / 2,
				FIELD_KINDS.line,
				0,
			],
			uStill: 1,
			uBloom: 0.42,
			uTap: tap?.since ?? -1,
			uTapAt: tap ? [tap.x, tap.y] : [0, 0],
			uFinger: finger,
			uPress: press,
			uBeat: beat,
			uSpin: spin,
		}
	}

	private filmValues(
		frame: OpeningFrame,
		stage: Stage,
		{ still = false }: FrameOptions,
		pointer: readonly [number, number],
	): Values {
		const field = frame.bleedField
		return {
			...this.sharedValues(stage),
			uTime: frame.time,
			uHitTime: frame.hitTime,
			uBleed: frame.bleed,
			uBleedField: [field.x, field.y, FIELD_KINDS[field.kind], field.value],
			uHit: frame.hit,
			uFuse: frame.fuse,
			uLamp: frame.lamp,
			uStill: still ? 1 : 0,
			uMidY: stage.top + stage.livertyHeight,
			uCrowdY: stage.crowdTop,
			uBloom: frame.bloom,
			uFilm: frame.values,
			uLight: frame.light,
			uPointer: pointer,
			uWords: UNIT_0,
			uShape: UNIT_0,
			uShapeTo: UNIT_1,
		}
	}

	/** The nearest letter wins in each channel, so the letters blend with MIN. */
	private drawWords(
		frame: OpeningFrame,
		stage: Stage,
		words: Buffer,
		values: Values,
	): void {
		const { gl } = this
		const far = farthest(stage)
		this.bind(UNIT_0, null)
		this.bind(UNIT_1, null)
		this.target(words)
		gl.clearColor(far, far, far, far)
		gl.clear(gl.COLOR_BUFFER_BIT)
		gl.enable(gl.BLEND)
		gl.blendEquation(gl.MIN)
		gl.blendFunc(gl.ONE, gl.ONE)
		const program = this.program('glyph', glyphVertex, `${common}\n${glyph}`)
		this.use(program, {
			...values,
			uCell: this.sheet!.sheet.cell,
			uChips: frame.dropsPieces ? 1 : 0,
		})
		for (const letter of frame.letters) {
			this.bind(UNIT_0, this.glyphs.get(letter.glyph)!)
			this.bind(UNIT_1, this.glyphs.get(letter.turnsInto ?? letter.glyph)!)
			this.set(program, letterValues(letter))
			gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
		}
		gl.blendEquation(gl.FUNC_ADD)
		gl.disable(gl.BLEND)
	}

	private uploadGlyphs(stretch: number): void {
		if (this.sheet && Math.abs(this.sheet.stretch - stretch) < 0.01) return
		const { gl } = this
		const sheet = this.painter.paint(stretch)
		this.sheet = { stretch, sheet }
		for (const texture of this.glyphs.values()) gl.deleteTexture(texture)
		this.glyphs.clear()
		for (const [letter, distances] of sheet.distances) {
			const texture = this.texture(false)
			gl.texImage2D(
				gl.TEXTURE_2D,
				0,
				gl.R16F,
				sheet.width,
				sheet.height,
				0,
				gl.RED,
				gl.FLOAT,
				distances,
			)
			this.glyphs.set(letter, texture)
		}
	}

	/** A new texture, bound to the unit in use. */
	private texture(mipmaps: boolean): WebGLTexture {
		const { gl } = this
		const texture = gl.createTexture()
		gl.bindTexture(gl.TEXTURE_2D, texture)
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
		gl.texParameteri(
			gl.TEXTURE_2D,
			gl.TEXTURE_MIN_FILTER,
			mipmaps ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR,
		)
		return texture
	}

	private buffer(mipmaps: boolean): Buffer {
		const { gl, canvas } = this
		const texture = this.texture(mipmaps)
		gl.texImage2D(
			gl.TEXTURE_2D,
			0,
			gl.RGBA16F,
			canvas.width,
			canvas.height,
			0,
			gl.RGBA,
			gl.HALF_FLOAT,
			null,
		)
		const framebuffer = gl.createFramebuffer()
		gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer)
		gl.framebufferTexture2D(
			gl.FRAMEBUFFER,
			gl.COLOR_ATTACHMENT0,
			gl.TEXTURE_2D,
			texture,
			0,
		)
		return { texture, framebuffer }
	}

	private program(name: string, vertex: string, fragment: string): Program {
		const known = this.programs.get(name)
		if (known) return known
		const { gl } = this
		const program = gl.createProgram()
		const shaders = [
			[gl.VERTEX_SHADER, vertex],
			[gl.FRAGMENT_SHADER, fragment],
		].map(([type, source]) => {
			const shader = gl.createShader(type as number)!
			gl.shaderSource(shader, source as string)
			gl.compileShader(shader)
			gl.attachShader(program, shader)
			return shader
		})
		gl.linkProgram(program)
		const made: Program = { program, shaders, uniforms: null }
		this.programs.set(name, made)
		return made
	}

	/** Reads the program's uniforms the first time, which waits for the linker. */
	private uniformsOf(
		entry: Program,
	): ReadonlyMap<string, WebGLUniformLocation> {
		if (entry.uniforms) return entry.uniforms
		const { gl } = this
		const { program, shaders } = entry
		if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
			throw new Error(
				[
					gl.isContextLost() ? 'The WebGL context was lost' : 'Shader failed',
					gl.getProgramInfoLog(program),
					...shaders.map((shader) => gl.getShaderInfoLog(shader)),
				]
					.filter(Boolean)
					.join('\n'),
			)
		}
		const uniforms = new Map<string, WebGLUniformLocation>()
		const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) as number
		for (let i = 0; i < count; i++) {
			const name = gl.getActiveUniform(program, i)?.name
			const location = name && gl.getUniformLocation(program, name)
			if (name && location) uniforms.set(name, location)
		}
		entry.uniforms = uniforms
		return uniforms
	}

	private use(entry: Program, values: Values): void {
		// Throws on a program that did not link, before it is used.
		this.uniformsOf(entry)
		this.gl.useProgram(entry.program)
		this.set(entry, values)
	}

	/** Sets the values the program has a uniform for. */
	private set(entry: Program, values: Values): void {
		const { gl } = this
		const uniforms = this.uniformsOf(entry)
		for (const [name, value] of Object.entries(values)) {
			const location = uniforms.get(name)
			if (!location) continue
			if (typeof value === 'number') {
				if (SAMPLERS.has(name)) gl.uniform1i(location, value)
				else gl.uniform1f(location, value)
			} else if (value.length === 2) gl.uniform2fv(location, value)
			else if (value.length === 3) gl.uniform3fv(location, value)
			else gl.uniform4fv(location, value)
		}
	}

	private bind(unit: number, texture: WebGLTexture | null): void {
		const { gl } = this
		gl.activeTexture(gl.TEXTURE0 + unit)
		gl.bindTexture(gl.TEXTURE_2D, texture)
	}

	private target(buffer: Buffer | null): void {
		const { gl, canvas } = this
		gl.bindFramebuffer(gl.FRAMEBUFFER, buffer?.framebuffer ?? null)
		gl.viewport(0, 0, canvas.width, canvas.height)
	}
}

/**
 * Whether the context has no graphics processor behind it. Browsers do not
 * refuse every software renderer when asked to (headless Chromium's default,
 * Mesa's llvmpipe), so its name is read as well.
 */
function drawsInSoftware(gl: WebGL2RenderingContext): boolean {
	const info = gl.getExtension('WEBGL_debug_renderer_info')
	const name = String(
		gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER),
	)
	return /swiftshader|llvmpipe|software|basic render/i.test(name)
}

const SAMPLERS: ReadonlySet<string> = new Set([
	'uWords',
	'uPicture',
	'uShape',
	'uShapeTo',
])

/** The largest distance the word buffer holds, in CSS pixels. */
const farthest = (stage: Stage): number => 0.27 * stage.livertySize

const CHANNELS = [
	[1, 0, 0, 0],
	[0, 1, 0, 0],
	[0, 0, 1, 0],
	[0, 0, 0, 1],
] as const

const letterValues = (letter: PlacedLetter): Values => ({
	uGlyph: [letter.x, letter.y, letter.size, letter.rotation],
	uScale: [letter.stretchX ?? 1, letter.stretchY ?? 1],
	uChannel: CHANNELS[letter.word],
	uMorph: letter.turned ?? 0,
	uErode: letter.erode ?? 0,
	uDropLines: letter.dropLines ?? 0,
	uCut: letter.cut ?? [0, 0, 0],
	uClip: letter.clip ?? [0, 0],
})
