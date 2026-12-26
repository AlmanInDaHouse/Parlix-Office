import { describe, expect, it } from 'vitest'
import * as z from 'zod'
import { type Endpoint, endpoints, Usage } from '../src/api/index.ts'

const all = Object.entries(endpoints) as [string, Endpoint][]

describe('the API described in the contracts', () => {
  it('has no two entries with the same method and path', () => {
    const routes = all.map(([, { method, path }]) => `${method} ${path.replace(/\{\w+\}/g, '{}')}`)
    expect(routes.filter((route, index) => routes.indexOf(route) !== index)).toEqual([])
  })

  it.each(all)('%s declares exactly the parameters of its path', (_name, { path, params }) => {
    const inPath = [...path.matchAll(/\{(\w+)\}/g)].map((match) => match[1])
    const declared = params instanceof z.ZodObject ? Object.keys(params.shape) : []
    expect(declared.sort()).toEqual(inPath.sort())
  })

  it.each(all)('%s can be described in OpenAPI', (_name, { params, query, body, response }) => {
    for (const input of [params, query, body]) {
      if (input) expect(() => z.toJSONSchema(input, { io: 'input' })).not.toThrow()
    }
    expect(() => z.toJSONSchema(response)).not.toThrow()
  })

  it('has nowhere to put what a person costs or how much they use the agents (section 12)', () => {
    expect(JSON.stringify(z.toJSONSchema(Usage))).not.toMatch(/person|user|member|employee/i)
  })
})
