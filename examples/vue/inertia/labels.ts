import type { NotificationLabels } from 'adonis-inertia-notifications/vue'

export type Locale = 'en' | 'pt-BR'

/**
 * The package's texts in Brazilian Portuguese (the most visible ones; a key
 * left out keeps its English default). English needs no table. Both are
 * built once, at module level: the same object for the same locale
 * re-renders nothing.
 */
const PT_BR: NotificationLabels = {
  toaster_label: 'Notificações',
  toast_dismiss: 'Dispensar: {title}',
  toast_type_success: 'Sucesso',
  toast_type_info: 'Informação',
  toast_type_warning: 'Aviso',
  toast_type_error: 'Erro',
  inbox_bell: 'Notificações',
  inbox_bell_new: ({ count, number }) =>
    number === 1 ? 'Notificações, 1 nova' : `Notificações, ${count} novas`,
  inbox_bell_paused: '{label}, pausadas',
  inbox_title: 'Notificações',
  inbox_title_count: '({count}) {title}',
  inbox_all: 'Todas',
  inbox_unread: 'Não lidas',
  inbox_snoozed: 'Adiadas',
  inbox_archived: 'Arquivadas',
  inbox_all_categories: 'Todas as categorias',
  inbox_mark_as_read: 'Marcar como lida',
  inbox_mark_as_unread: 'Marcar como não lida',
  inbox_mark_all_as_read: 'Marcar todas como lidas',
  inbox_archive: 'Arquivar',
  inbox_archive_all: 'Arquivar todas',
  inbox_unarchive: 'Mover para a caixa de entrada',
  inbox_delete: 'Excluir',
  inbox_select: 'Selecionar: {title}',
  inbox_unread_state: 'Não lida',
  inbox_show_more: 'Mostrar mais {count}',
  inbox_show_less: 'Mostrar menos',
  inbox_snooze: 'Adiar',
  inbox_unsnooze: 'Desfazer adiamento',
  inbox_snooze_until: 'Adiar até',
  inbox_snoozed_until: 'Adiada até {time}',
  inbox_snooze_later_today: 'Mais tarde hoje',
  inbox_snooze_tomorrow: 'Amanhã',
  inbox_snooze_next_week: 'Próxima semana',
  inbox_pause: 'Pausar notificações',
  inbox_pause_for: 'Por {duration}',
  inbox_pause_tomorrow: 'Até amanhã',
  inbox_paused_until: 'Notificações pausadas até {time}',
  inbox_resume: 'Retomar',
  inbox_resumed: 'Notificações retomadas',
  inbox_selection: 'Notificações selecionadas',
  inbox_select_all: 'Selecionar todas',
  inbox_selected: '{count} selecionadas',
  inbox_unread_selected: 'Marcar selecionadas como não lidas',
  inbox_snooze_selected: 'Adiar selecionadas',
  inbox_archive_selected: 'Arquivar selecionadas',
  inbox_clear_selection: 'Limpar seleção',
  inbox_loading: 'Carregando notificações…',
  inbox_empty: 'Você não tem notificações.',
  inbox_empty_unread: 'Você não tem notificações não lidas.',
  inbox_empty_snoozed: 'Você não tem notificações adiadas.',
  inbox_empty_archived: 'Você não tem notificações arquivadas.',
  inbox_error: 'Não foi possível carregar as notificações.',
  inbox_retry: 'Tentar de novo',
  inbox_show_new: '{count} novas',
  inbox_view_all: 'Ver todas as notificações',
  inbox_load_more: 'Carregar mais',
  inbox_today: 'Hoje',
  inbox_yesterday: 'Ontem',
  inbox_preferences_title: 'Preferências de notificação',
}

const TABLES: Record<Locale, NotificationLabels> = { 'en': {}, 'pt-BR': PT_BR }

export function labelsFor(locale: Locale): NotificationLabels {
  return TABLES[locale]
}
