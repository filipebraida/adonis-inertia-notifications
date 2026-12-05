import type { NotificationLabels } from 'adonis-inertia-notifications/vue'

export type Locale = 'en' | 'pt-BR'

/**
 * The package's texts in Brazilian Portuguese: every key of
 * `DEFAULT_TRANSLATIONS`, so a pt-BR page shows no English. English needs
 * no table (`{}`: the defaults). Both are built once, at module level: the
 * same object for the same locale re-renders nothing. A function value
 * picks a plural from the number it is given (`number`, or `count` where
 * the count is the only parameter).
 */
const PT_BR: NotificationLabels = {
  toaster_label: 'Notificações',
  toaster_label_with_hotkey: '{label} ({hotkey})',
  toaster_hotkey_alt: 'Alt',
  toaster_hotkey_ctrl: 'Ctrl',
  toaster_hotkey_meta: 'Meta',
  toaster_hotkey_shift: 'Shift',
  toaster_hotkey_separator: '+',
  toast_dismiss: 'Dispensar: {title}',
  toast_count: '×{count}',
  toast_type_default: '',
  toast_type_success: 'Sucesso',
  toast_type_info: 'Informação',
  toast_type_warning: 'Aviso',
  toast_type_error: 'Erro',
  toast_type_loading: '',

  error_toast_403: 'Você não tem permissão para esta ação.',
  error_toast_419: 'Esta página expirou.',
  error_toast_419_description: 'Recarregue a página e tente de novo.',
  error_toast_429: 'Muitas solicitações.',
  error_toast_429_description: 'Aguarde um momento e tente de novo.',
  error_toast_5xx: 'Algo deu errado.',
  error_toast_5xx_description: 'Tente de novo mais tarde.',
  error_toast_network: 'Parece que você está sem conexão.',
  error_toast_network_description: 'Verifique sua conexão e tente de novo.',

  inbox_bell: 'Notificações',
  inbox_bell_new: ({ count, number }) =>
    number === 1 ? 'Notificações, 1 nova' : `Notificações, ${count} novas`,
  inbox_bell_paused: '{label}, pausadas',
  inbox_result_done: 'Concluído',

  inbox_item_control: '{action}: {title}',
  inbox_mark_as_read: 'Marcar como lida',
  inbox_mark_as_unread: 'Marcar como não lida',
  inbox_archive: 'Arquivar',
  inbox_unarchive: 'Mover para a caixa de entrada',
  inbox_delete: 'Excluir',
  inbox_select: 'Selecionar: {title}',
  inbox_unread_state: 'Não lida',
  inbox_announcement: 'Comunicado',
  inbox_announcement_remove: 'Remover',
  inbox_just_now: 'Agora mesmo',
  inbox_show_more: 'Mostrar mais {count}',
  inbox_show_less: 'Mostrar menos',
  inbox_snooze: 'Adiar',
  inbox_unsnooze: 'Desfazer adiamento',
  inbox_snooze_until: 'Adiar até',
  inbox_snoozed_until: 'Adiada até {time}',
  inbox_snooze_later_today: 'Mais tarde hoje',
  inbox_snooze_tomorrow: 'Amanhã',
  inbox_snooze_next_week: 'Próxima semana',
  inbox_snooze_times_updated: 'Os horários foram atualizados',
  inbox_mute: 'Silenciar conversa',
  inbox_unmute: 'Reativar conversa',
  inbox_muted: 'Conversa silenciada',
  inbox_actors_and_other: '{name} e {other}',
  inbox_actors_and_others: ({ name, count }) =>
    Number(count) === 1 ? `${name} e mais 1 pessoa` : `${name} e mais ${count} pessoas`,

  inbox_title_count: '({count}) {title}',

  inbox_title: 'Notificações',
  inbox_all: 'Todas',
  inbox_unread: 'Não lidas',
  inbox_snoozed: 'Adiadas',
  inbox_archived: 'Arquivadas',
  inbox_mark_all_as_read: 'Marcar todas como lidas',
  inbox_archive_all: 'Arquivar todas',
  inbox_more_actions: 'Mais ações',
  inbox_categories: 'Categorias',
  inbox_all_categories: 'Todas as categorias',
  inbox_pause: 'Pausar notificações',
  inbox_pause_for: 'Por {duration}',
  inbox_pause_tomorrow: 'Até amanhã',
  inbox_paused_until: 'Notificações pausadas até {time}',
  inbox_resume: 'Retomar',
  inbox_resumed: 'Notificações retomadas',

  inbox_selection: 'Notificações selecionadas',
  inbox_select_all: 'Selecionar todas',
  inbox_selected: ({ count }) => (Number(count) === 1 ? '1 selecionada' : `${count} selecionadas`),
  inbox_read_selected: 'Marcar selecionadas como lidas',
  inbox_unread_selected: 'Marcar selecionadas como não lidas',
  inbox_snooze_selected: 'Adiar selecionadas',
  inbox_unsnooze_selected: 'Desfazer adiamento das selecionadas',
  inbox_archive_selected: 'Arquivar selecionadas',
  inbox_unarchive_selected: 'Mover selecionadas para a caixa de entrada',
  inbox_delete_selected: 'Excluir selecionadas',
  inbox_clear_selection: 'Limpar seleção',

  inbox_loading: 'Carregando notificações…',
  inbox_empty: 'Você não tem notificações.',
  inbox_empty_unread: 'Você não tem notificações não lidas.',
  inbox_empty_snoozed: 'Você não tem notificações adiadas.',
  inbox_empty_archived: 'Você não tem notificações arquivadas.',
  inbox_error: 'Não foi possível carregar as notificações.',
  inbox_retry: 'Tentar de novo',
  inbox_show_new: ({ count }) => (Number(count) === 1 ? '1 nova' : `${count} novas`),
  inbox_view_all: 'Ver todas as notificações',
  inbox_update_failed: 'Não foi possível atualizar a notificação.',

  inbox_preferences_title: 'Preferências de notificação',
  inbox_preferences_category: 'Categoria',
  inbox_preferences_locked: 'Sempre ativa',
  inbox_preferences_global: 'Todas as notificações',
  inbox_preferences_global_description:
    'Desative um canal para todas as categorias, exceto as que estão sempre ativas.',
  inbox_preferences_toggle: '{category}: {channel}',
  inbox_preferences_toggle_disabled: '{label}, {reason}',
  inbox_preferences_channel_off: '{channel} está desativado em {global}',
  inbox_preferences_needs_inbox: 'Ative {inbox} para usar {channel}',
  inbox_preferences_empty: 'Não há preferências de notificação que você possa mudar.',
  inbox_preferences_loading: 'Carregando preferências…',
  inbox_preferences_error: 'Não foi possível carregar as preferências.',
  inbox_preferences_reload_failed: 'Não foi possível carregar as preferências mais recentes.',
  inbox_preferences_retry: 'Tentar de novo',
  inbox_preferences_save_failed: 'Não foi possível salvar suas preferências.',
  inbox_preferences_frequency: 'Frequência',
  inbox_preferences_frequency_label: '{category}: frequência',
  inbox_preferences_frequency_instant: 'Na hora',
  inbox_preferences_frequency_hourly: 'Resumo por hora',
  inbox_preferences_frequency_daily: 'Resumo diário',
  inbox_preferences_frequency_weekly: 'Resumo semanal',
  inbox_preferences_frequency_needs_digest_channel: 'Ative {channel} para escolher a frequência',
  inbox_preferences_frequency_invalid: 'Esta frequência não é mais oferecida.',
  inbox_preferences_frequency_unavailable: 'Nenhum canal de resumo está ativo nesta categoria',
  inbox_preferences_frequency_not_offered: '{frequency} (não é mais oferecida)',
  inbox_preferences_zone_refused:
    'Não foi possível salvar o fuso horário do seu navegador; seus resumos mantêm o fuso salvo antes.',
  inbox_preferences_hours: 'Horário de notificação',
  inbox_preferences_hours_description:
    'Fora destes horários, os e-mails esperam e as notificações chegam sem aviso nem som. As categorias sempre ativas continuam enviando.',
  inbox_preferences_hours_start: 'De',
  inbox_preferences_hours_end: 'Até',
  inbox_preferences_hours_day: 'Horário de notificação na {day}',
  inbox_preferences_hours_off: 'As notificações esperam o dia todo',
  inbox_preferences_hours_add: 'Adicionar horário',
  inbox_preferences_hours_add_label: 'Adicionar horário na {day}',
  inbox_preferences_hours_remove: 'Remover',
  inbox_preferences_hours_remove_label: 'Remover {start} a {end} na {day}',
  inbox_preferences_hours_all_day: 'O dia todo',
  inbox_preferences_hours_next_day: '{time} do dia seguinte',
  inbox_preferences_hours_invalid: 'Informe um início e um fim para cada faixa.',
  inbox_preferences_hours_too_many: 'Um dia pode ter no máximo {max} faixas.',
  inbox_preferences_hours_empty_week:
    'Mantenha horários em pelo menos um dia enquanto o horário de notificação estiver ativo.',
  inbox_preferences_hours_not_saved: 'Não foi possível salvar seu horário de notificação.',
  inbox_preferences_hours_last_day: 'Pelo menos um dia mantém seus horários.',
  inbox_preferences_hours_no_room: 'Não há espaço para outra faixa antes da meia-noite.',
  inbox_preferences_hours_start_label: '{day}, faixa {number}: de',
  inbox_preferences_hours_end_label: '{day}, faixa {number}: até',
  inbox_preferences_hours_zone: 'Horários em {zone}',
  inbox_preferences_hours_zone_refused:
    'Não foi possível salvar o fuso horário do seu navegador; estes horários mantêm o fuso salvo antes.',
  inbox_preferences_hours_off_note:
    'Estes horários valem quando o horário de notificação estiver ativo.',
  inbox_preferences_hours_load_failed: 'Não foi possível carregar seu horário de notificação.',
  inbox_preferences_hours_description_no_digests:
    'Fora destes horários, as notificações chegam sem aviso nem som. As categorias sempre ativas continuam enviando.',

  inbox_push_device: 'Notificações push neste aparelho',
  inbox_push_off:
    'Desativadas. Ative para receber notificações neste aparelho, mesmo com o app fechado.',
  inbox_push_on: 'Ativadas. Este aparelho recebe as categorias que você escolheu para push.',
  inbox_push_turn_on: 'Ativar neste aparelho',
  inbox_push_turn_off: 'Desativar',
  inbox_push_turning_on: 'Ativando…',
  inbox_push_turning_off: 'Desativando…',
  inbox_push_blocked:
    'As notificações estão bloqueadas para este site. Permita-as nas configurações do site no navegador para ativar as notificações push.',
  inbox_push_home_screen:
    'No iPhone e no iPad, as notificações push só funcionam pela Tela de Início. Toque em Compartilhar, escolha Adicionar à Tela de Início e abra o app por lá.',
  inbox_push_insecure:
    'As notificações push precisam de uma conexão segura. Abra este site por HTTPS para ativá-las.',
  inbox_push_brave:
    'O Brave bloqueia as notificações push até você ativar "Usar os serviços do Google para mensagens push" nas configurações de privacidade. Ative e tente de novo.',
  inbox_push_failed: 'Não foi possível ativar as notificações push neste aparelho.',
  inbox_push_failed_off: 'Não foi possível desativar as notificações push neste aparelho.',
  inbox_push_retry: 'Tentar de novo',
  inbox_push_devices: 'Outros aparelhos com notificações push',
  inbox_push_device_name: '{browser} em {platform}',
  inbox_push_device_unknown: 'Navegador desconhecido',
  inbox_push_device_active: 'Ativo {time}',
  inbox_push_device_active_now: 'Ativo agora mesmo',
  inbox_push_device_remove: 'Remover',
  inbox_push_device_remove_label: 'Remover {device}',
  inbox_push_remove_failed: 'Não foi possível remover o aparelho.',
  inbox_dismiss_error: 'Dispensar',
  inbox_load_more: 'Carregar mais',
  inbox_today: 'Hoje',
  inbox_yesterday: 'Ontem',

  inbox_toast_view: 'Ver',
  inbox_toast_view_alt: 'Também nas suas notificações.',
}

const TABLES: Record<Locale, NotificationLabels> = { 'en': {}, 'pt-BR': PT_BR }

export function labelsFor(locale: Locale): NotificationLabels {
  return TABLES[locale]
}
