import type { MetricCode } from "../../shared/rdpMetrics";
import { L } from "./ConnectionDialogs";
// UI text is selected at render time, so an open panel follows changes of language.
const messages: Record<MetricCode, [string, string]> = {
  ended: ["RDP-сеанс уже закрыт.", "The RDP session is closed."],
  "not-ready": [
    "Дождитесь завершения входа в RDP.",
    "Wait for RDP sign-in to finish.",
  ],
  platform: [
    "Запрос CIM доступен только из Portico для Windows.",
    "CIM queries require Portico for Windows.",
  ],
  busy: [
    "Запрос для этого сеанса уже выполняется.",
    "A query is already running for this session.",
  ],
  cooldown: [
    "Между запросами нужно подождать 3 секунды.",
    "Allow three seconds between requests.",
  ],
  declined: [
    "Запрос отменён. К серверу не обращались.",
    "Cancelled. No request was sent to the server.",
  ],
  loopback: [
    "Адрес указывает на этот ПК. Portico не выдаёт локальные показатели за данные удалённой Windows.",
    "This address points to the client PC. Local counters are not shown as remote Windows data.",
  ],
  "dns-name": [
    "Для запроса Kerberos используйте DNS-имя удалённой Windows, например pc.contoso.com, а не IP-адрес. Текущее RDP-подключение менять не нужно.",
    "Kerberos monitoring needs the Windows DNS name, e.g. pc.contoso.com, rather than an IP address. Your current RDP session is unaffected.",
  ],
  access: [
    "Windows отказала в доступе к CIM. Проверяются права учётной записи, под которой запущен Portico, а не пользователя внутри RDP.",
    "Windows denied CIM access. It checks the account running Portico, not the user signed in through RDP.",
  ],
  kerberos: [
    "Не удалось пройти проверку Kerberos. Проверьте доменную учётную запись клиента и DNS-имя сервера.",
    "Kerberos authentication failed. Check the client’s domain account and the server DNS name.",
  ],
  transport: [
    "Не удалось связаться с WinRM. Доступность удалённого рабочего стола не означает, что доступен WinRM.",
    "WinRM could not be reached. A working remote desktop does not imply that WinRM is reachable.",
  ],
  timeout: [
    "Windows не ответила за отведённое время. Повторите запрос позже.",
    "Windows did not respond before the timeout. Try again later.",
  ],
  session: [
    "Не удалось открыть отдельный сеанс CIM. Проверьте DNS-имя, доступность WinRM и доменную учётную запись клиента.",
    "Could not open a separate CIM session. Check the DNS name, WinRM availability and the client’s domain account.",
  ],
  query: [
    "Сеанс CIM открыт, но Windows не вернула показатели.",
    "The CIM session opened, but Windows did not return counters.",
  ],
  dns: [
    "Не удалось разрешить имя сервера. Проверьте доменное DNS-имя.",
    "Could not resolve the server name. Check the domain DNS name.",
  ],
  collector: [
    "Не удалось выполнить запрос или прочитать ответ. Сеанс RDP не прерван.",
    "The query could not run or its reply could not be read. The RDP session is unaffected.",
  ],
  "script-policy": [
    "Политика PowerShell на компьютере с Portico не разрешила запуск сборщика показателей.",
    "PowerShell policy on the computer running Portico blocked the metrics collector.",
  ],
};
export const metricMessage = (code: MetricCode) => L(...messages[code]);
