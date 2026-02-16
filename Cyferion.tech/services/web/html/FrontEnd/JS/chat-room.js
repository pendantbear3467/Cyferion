(function () {
  "use strict";

  function wsUrl() {
    var host = (location && location.hostname) ? String(location.hostname) : 'localhost';
    var proto = (location && location.protocol) === 'https:' ? 'wss:' : 'ws:';
    return proto + '//' + host + ':6789';
  }

  function appendLog(text) {
    var log = document.getElementById('chatLog');
    if (!log) return;
    log.value = (log.value ? log.value + "\n" : "") + String(text);
    log.scrollTop = log.scrollHeight;
  }

  function setStatus(text) {
    var el = document.querySelector('[data-chat-status]');
    if (el) el.textContent = String(text);
  }

  function main() {
    var sendBtn = document.getElementById('sendBtn');
    var input = document.getElementById('chatInput');

    var socket = new WebSocket(wsUrl());
    setStatus('Connecting…');

    socket.addEventListener('open', function () {
      setStatus('Connected');
      appendLog('[system] connected');
    });

    socket.addEventListener('close', function () {
      setStatus('Disconnected');
      appendLog('[system] disconnected');
    });

    socket.addEventListener('error', function () {
      setStatus('Error');
      appendLog('[system] connection error');
    });

    socket.addEventListener('message', function (ev) {
      var data;
      try { data = JSON.parse(ev.data); } catch (e) { data = { type: 'chat', text: String(ev.data) }; }

      if (data.type === 'welcome') {
        appendLog('[system] welcome: ' + data.id);
        return;
      }

      if (data.type === 'peer-join') {
        appendLog('[system] peer joined: ' + data.id);
        return;
      }

      if (data.type === 'peer-leave') {
        appendLog('[system] peer left: ' + data.id);
        return;
      }

      if (data.type === 'chat') {
        var from = data.from ? String(data.from).slice(0, 6) : 'anon';
        appendLog('[' + from + '] ' + String(data.text || ''));
        return;
      }
    });

    function send() {
      var text = input ? String(input.value || '').trim() : '';
      if (!text) return;
      if (socket.readyState !== WebSocket.OPEN) {
        appendLog('[system] not connected');
        return;
      }
      socket.send(JSON.stringify({ type: 'chat', text: text }));
      if (input) input.value = '';
    }

    if (sendBtn) sendBtn.addEventListener('click', send);
    if (input) input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        send();
      }
    });
  }

  document.addEventListener('DOMContentLoaded', function () {
    try { main(); } catch (e) { /* ignore */ }
  });
})();
