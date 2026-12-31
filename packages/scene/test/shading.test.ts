import { MeshStandardMaterial, ShaderLib, type WebGLProgramParametersWithUniforms } from 'three'
import { describe, expect, it } from 'vitest'
import { createOfficeLight, litBy } from '../src/light/shading.ts'

/** What Three hands over before compiling, with the pieces of its shaders still by their names. */
function taught(material: MeshStandardMaterial) {
  const { vertexShader, fragmentShader } = ShaderLib.standard
  const shader = { uniforms: {}, vertexShader, fragmentShader }
  // Nothing of the renderer is used, and here there is none.
  material.onBeforeCompile(shader as WebGLProgramParametersWithUniforms, undefined as never)
  return shader
}

describe('la luz de la oficina en los materiales de Three', () => {
  const paint = { name: 'raya', uniforms: {}, declarations: '// declarado', color: '// pintado' }
  const { vertexShader, fragmentShader } = taught(
    litBy(createOfficeLight(), new MeshStandardMaterial(), { shadowRays: 6, paint }),
  )

  // Text is replaced inside the code of another library: if it changes, nothing would complain.
  it('encuentra en los shaders de esta versión todo lo que cambia', () => {
    for (const mark of ['varying vec3 vOfficePosition', 'vOfficePosition = (']) {
      expect(vertexShader).toContain(mark)
    }
    for (const mark of [
      'varying vec3 vOfficePosition',
      '// declarado',
      '// pintado',
      'OFFICE_SHADOW_RAYS 6',
      'float officeShadow( float facing',
      'officeShadow( dot( geometryNormal, directLight.direction ), directionalShadowMap[ i ]',
      'reflectedLight.indirectDiffuse *= officeOcclusion',
    ]) {
      expect(fragmentShader, mark).toContain(mark)
    }
  })

  it('lee de cada esquina de qué está hecha, si el cuerpo lo dice', () => {
    const dressed = taught(
      litBy(createOfficeLight(), new MeshStandardMaterial(), { isDressed: true }),
    )
    expect(dressed.vertexShader).toContain('attribute vec4 finish')
    expect(dressed.vertexShader).toContain('instanceColor.rgb * finish.z')
    expect(dressed.vertexShader).not.toContain('#include <color_vertex>')
    for (const mark of [
      'roughnessFactor *= vOfficeFinish.x',
      'metalnessFactor *= vOfficeFinish.y',
      'totalEmissiveRadiance += vOfficeGlow',
    ]) {
      expect(dressed.fragmentShader, mark).toContain(mark)
    }
    expect(vertexShader).not.toContain('finish')
  })

  it('no deja la sombra de Three a medias', () => {
    expect(fragmentShader).not.toContain('getShadow( directionalShadowMap')
    expect(fragmentShader).not.toContain('float getShadow( sampler2DShadow')
  })
})
