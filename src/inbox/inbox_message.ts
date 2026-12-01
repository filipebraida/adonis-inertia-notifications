import type { TransactionClientContract } from '@adonisjs/lucid/types/database'

import type { InboxData, ToastType } from '../types.js'
import type { ToastAction } from '../toast/toast_action.js'

type Actor = { name: string; avatar?: string | null }
type ActorSource = Actor | { toInboxActor(): Actor }

/**
 * Descreve o conteúdo de uma notificação da inbox. É um builder puro: o canal
 * do Facteur lê os getters e grava a linha, então nada aqui toca banco ou
 * container. Categoria, grupo e tipo ficam fora do `InboxData` porque são
 * colunas da linha, não parte do payload.
 */
export class InboxMessage {
  #data: InboxData
  #type: string | null = null
  #category: string | null = null
  #group: string | null = null
  #unique: { key: string; mode: 'key' | 'once' } | null = null
  #quiet = false
  #trx: TransactionClientContract | null = null

  private constructor(title: string, values: Record<string, unknown>) {
    this.#data = {
      title,
      titleValues: values,
      body: null,
      bodyValues: {},
      icon: null,
      image: null,
      url: null,
      actions: [],
      actor: null,
      toast: null,
      meta: {},
    }
  }

  static make(title: string, values: Record<string, unknown> = {}): InboxMessage {
    return new InboxMessage(title, values)
  }

  body(text: string, values: Record<string, unknown> = {}): this {
    this.#data.body = text
    this.#data.bodyValues = values
    return this
  }

  url(href: string): this {
    this.#data.url = href
    return this
  }

  action(a: ToastAction): this {
    this.#data.actions.push(a.toJSON())
    return this
  }

  actions(list: ToastAction[]): this {
    for (const a of list) this.action(a)
    return this
  }

  icon(name: string): this {
    this.#data.icon = name
    return this
  }

  image(src: string): this {
    this.#data.image = src
    return this
  }

  actor(a: ActorSource): this {
    const actor = 'toInboxActor' in a ? a.toInboxActor() : a
    this.#data.actor = { name: actor.name, avatar: actor.avatar ?? null }
    return this
  }

  category(c: string): this {
    this.#category = c
    return this
  }

  group(g: string): this {
    this.#group = g
    return this
  }

  /** Substitui a notificação existente com a mesma chave. */
  key(k: string): this {
    this.#unique = { key: k, mode: 'key' }
    return this
  }

  /** Ignora o envio se já existir uma notificação com a mesma chave. */
  once(k: string): this {
    this.#unique = { key: k, mode: 'once' }
    return this
  }

  with(meta: Record<string, unknown>): this {
    this.#data.meta = { ...this.#data.meta, ...meta }
    return this
  }

  toast(t: ToastType): this {
    this.#data.toast = t
    return this
  }

  quiet(): this {
    this.#quiet = true
    return this
  }

  type(id: string): this {
    this.#type = id
    return this
  }

  /**
   * Deriva tipo e categoria da classe da notificação do Facteur. O que já foi
   * definido por `.type()` ou `.category()` não é sobrescrito, para que a
   * chamada explícita sempre vença, em qualquer ordem.
   */
  from(notification: object): this {
    const ctor = notification.constructor as { name: string; options?: Record<string, any> }
    const options = ctor.options
    this.#type ??= options?.identifier ?? ctor.name
    this.#category ??= options?.category ?? null
    return this
  }

  useTransaction(trx: TransactionClientContract): this {
    this.#trx = trx
    return this
  }

  getType(): string | null {
    return this.#type
  }

  getCategory(): string | null {
    return this.#category
  }

  getGroup(): string | null {
    return this.#group
  }

  getUniqueKey(): { key: string; mode: 'key' | 'once' } | null {
    return this.#unique
  }

  isQuiet(): boolean {
    return this.#quiet
  }

  getTransaction(): TransactionClientContract | null {
    return this.#trx
  }

  toData(): InboxData {
    // O destino é uma coluna JSON, então a cópia segue a semântica de JSON:
    // respeita toJSON (ex.: DateTime vira ISO) e descarta funções.
    return JSON.parse(JSON.stringify(this.#data))
  }
}
