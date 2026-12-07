document.addEventListener("DOMContentLoaded", () => {
  marcarPaginaAtiva();
  configurarAmpliacaoImagem();
  configurarPlayersMidi();
  configurarQuizz();
});

function marcarPaginaAtiva() {
  const atual = window.location.pathname.split("/").pop() || "index.html";
  document.querySelectorAll(".menu a").forEach((link) => {
    if (link.getAttribute("href") === atual) {
      link.classList.add("ativo");
    }
  });
}

function configurarAmpliacaoImagem() {
  const modal = document.getElementById("modalImagem");
  const imgModal = document.getElementById("imgAmpliada");
  const legenda = document.getElementById("legendaImagem");
  const btnFechar = document.getElementById("fecharModal");
  if (!modal || !imgModal || !btnFechar) return;

  document.querySelectorAll(".circulo img").forEach((img) => {
    img.addEventListener("click", () => {
      imgModal.src = img.src;
      imgModal.alt = img.alt;
      if (legenda) legenda.textContent = img.alt || img.getAttribute("src");
      modal.classList.add("aberto");
    });
  });

  btnFechar.addEventListener("click", () => modal.classList.remove("aberto"));
  modal.addEventListener("click", (e) => {
    if (e.target === modal) modal.classList.remove("aberto");
  });
}

function configurarPlayersMidi() {
  let ctx = null;
  let timers = [];
  let botaoAtivo = null;
  let statusAtivo = null;

  function parar() {
    timers.forEach((t) => clearTimeout(t));
    timers = [];
    if (ctx) {
      ctx.close();
      ctx = null;
    }
    if (botaoAtivo) {
      botaoAtivo.textContent = botaoAtivo.dataset.labelOriginal || "Tocar MIDI";
    }
    if (statusAtivo) {
      statusAtivo.textContent = "Parado";
    }
    botaoAtivo = null;
    statusAtivo = null;
  }

  function freqMidi(nota) {
    return 440 * Math.pow(2, (nota - 69) / 12);
  }

  function lerVarLen(bytes, posObj) {
    let valor = 0;
    while (posObj.i < bytes.length) {
      const b = bytes[posObj.i++];
      valor = (valor << 7) | (b & 0x7f);
      if ((b & 0x80) === 0) break;
    }
    return valor;
  }

  function lerNotasMidi(bytes) {
    const notas = [];
    let pos = 0;
    let ppqn = 480;
    let tempoMicro = 500000; // 120 BPM padrão

    while (pos + 8 <= bytes.length) {
      const chunkId = String.fromCharCode(bytes[pos], bytes[pos + 1], bytes[pos + 2], bytes[pos + 3]);
      const tam =
        ((bytes[pos + 4] << 24) >>> 0) |
        (bytes[pos + 5] << 16) |
        (bytes[pos + 6] << 8) |
        bytes[pos + 7];
      pos += 8;
      if (pos + tam > bytes.length) break;

      if (chunkId === "MThd" && tam >= 6) {
        ppqn = (bytes[pos + 4] << 8) | bytes[pos + 5];
        pos += tam;
        continue;
      }

      if (chunkId === "MTrk") {
        const fimTrilha = pos + tam;
        const p = { i: pos };
        let tickAtual = 0;
        let tempoSegundos = 0;
        let ultimoTick = 0;
        let statusAtual = 0;
        const ativas = new Map();

        while (p.i < fimTrilha) {
          const delta = lerVarLen(bytes, p);
          tickAtual += delta;
          tempoSegundos += ((tickAtual - ultimoTick) / ppqn) * (tempoMicro / 1000000);
          ultimoTick = tickAtual;

          if (p.i >= fimTrilha) break;
          let statusByte = bytes[p.i];
          if (statusByte >= 0x80) {
            statusAtual = statusByte;
            p.i++;
          } else {
            statusByte = statusAtual;
          }

          if (statusByte === 0xff) {
            const tipoMeta = bytes[p.i++];
            const lenMeta = lerVarLen(bytes, p);
            if (tipoMeta === 0x51 && lenMeta === 3 && p.i + 3 <= fimTrilha) {
              tempoMicro = (bytes[p.i] << 16) | (bytes[p.i + 1] << 8) | bytes[p.i + 2];
            }
            p.i += lenMeta;
          } else if (statusByte === 0xf0 || statusByte === 0xf7) {
            const lenSysex = lerVarLen(bytes, p);
            p.i += lenSysex;
          } else {
            const tipoEvento = statusByte & 0xf0;
            const d1 = p.i < fimTrilha ? bytes[p.i++] : 0;
            const d2 = tipoEvento === 0xc0 || tipoEvento === 0xd0 ? 0 : p.i < fimTrilha ? bytes[p.i++] : 0;

            if (tipoEvento === 0x90 && d2 > 0) {
              ativas.set(d1, { nota: d1, inicio: tempoSegundos, vel: d2 });
            } else if (tipoEvento === 0x80 || (tipoEvento === 0x90 && d2 === 0)) {
              const aberta = ativas.get(d1);
              if (aberta) {
                notas.push({
                  nota: aberta.nota,
                  instante: aberta.inicio,
                  duracao: Math.max(0.08, tempoSegundos - aberta.inicio),
                  vel: aberta.vel
                });
                ativas.delete(d1);
              }
            }
          }
        }

        ativas.forEach((aberta) => {
          notas.push({
            nota: aberta.nota,
            instante: aberta.inicio,
            duracao: 0.25,
            vel: aberta.vel
          });
        });

        pos = fimTrilha;
      } else {
        pos += tam;
      }
    }

    return notas.sort((a, b) => a.instante - b.instante);
  }

  document.querySelectorAll("[data-midi]").forEach((btn) => {
    btn.dataset.labelOriginal = btn.textContent;
    const status = btn.closest(".card")?.querySelector("small") || btn.nextElementSibling;

    btn.addEventListener("click", async () => {
      const mesmoBotao = botaoAtivo === btn;
      parar();
      if (mesmoBotao) return;

      const arquivo = btn.getAttribute("data-midi");
      try {
        if (status) status.textContent = `Carregando ${arquivo}...`;
        const resp = await fetch(arquivo);
        if (!resp.ok) throw new Error("Arquivo não encontrado");

        const bytes = new Uint8Array(await resp.arrayBuffer());
        const notas = lerNotasMidi(bytes);
        if (!notas.length) {
          if (status) status.textContent = "Nenhuma nota MIDI encontrada no arquivo";
          return;
        }

        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        ctx = new AudioCtx();
        botaoAtivo = btn;
        statusAtivo = status;
        btn.textContent = "Parar MIDI";
        if (status) status.textContent = "Tocando...";

        let maiorFim = 0;

        notas.forEach(({ nota, instante, duracao, vel }) => {
          const fimNota = instante + duracao;
          if (fimNota > maiorFim) maiorFim = fimNota;

          const id = setTimeout(() => {
            if (!ctx || ctx.state === "closed") return;
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            const pico = Math.min(0.15, Math.max(0.02, (vel / 127) * 0.12));
            osc.type = "sine";
            osc.frequency.value = freqMidi(nota);
            gain.gain.setValueAtTime(pico, ctx.currentTime);
            gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + duracao);
            osc.connect(gain).connect(ctx.destination);
            osc.start();
            osc.stop(ctx.currentTime + duracao + 0.02);
          }, instante * 1000);
          timers.push(id);
        });

        const fim = setTimeout(() => {
          parar();
        }, (maiorFim + 0.3) * 1000);
        timers.push(fim);
      } catch {
        if (status) {
          status.textContent = `Erro ao carregar ${arquivo} (use Live Server e coloque o .mid em midia/)`;
        }
      }
    });
  });
}

function configurarQuizz() {
  const area = document.getElementById("areaQuizz");
  if (!area) return;

  const perguntas = [
    {
      q: "Qual diferença básica entre imagem matricial e vetorial?",
      opcoes: [
        "Matricial usa pixels; vetorial usa formas/matemática",
        "Matricial não abre no navegador",
        "Vetorial só serve para vídeo"
      ],
      certa: 0
    },
    {
      q: "Qual elemento HTML é usado para animações escaláveis na web?",
      opcoes: ["<svg>", "<marquee>", "<bgsound>"],
      certa: 0
    }
  ];

  perguntas.forEach((item, idx) => {
    const div = document.createElement("div");
    div.className = "bloco-texto";
    div.style.marginBottom = "1rem";
    div.innerHTML = `<p><strong>${idx + 1}. ${item.q}</strong></p>`;

    item.opcoes.forEach((op, i) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "btn-acao";
      b.style.marginRight = "0.5rem";
      b.style.marginTop = "0.4rem";
      b.textContent = op;
      b.addEventListener("click", () => {
        b.classList.add(i === item.certa ? "btn-acao" : "alerta");
        b.textContent = i === item.certa ? `${op} (Correto)` : `${op} (Incorreto)`;
      });
      div.appendChild(b);
    });

    area.appendChild(div);
  });
}

function configurarQuizz() {
  const area = document.getElementById("areaQuizz");
  if (!area) return;

  const bancoPerguntas = [
    {
      q: "Qual a diferença básica entre uma imagem matricial e uma imagem vetorial?",
      opcoes: [
        "A matricial usa grade de pixels; a vetorial usa formas geométricas e fórmulas matemáticas",
        "A matricial só existe em movimento; a vetorial é sempre uma fotografia",
        "A vetorial não pode ser ampliada; a matricial escala sem perda"
      ],
      certa: 0
    },
    {
      q: "O que acontece quando uma imagem matricial é ampliada além do tamanho original?",
      opcoes: [
        "Pode apresentar perda de nitidez e bordas serrilhadas ou quadriculadas",
        "Aumenta automaticamente a fidelidade do som do sistema",
        "Converte todas as cores em escala de cinza"
      ],
      certa: 0
    },
    {
      q: "Qual é a principal vantagem das imagens vetoriais em logotipos e desenhos técnicos?",
      opcoes: [
        "Podem ser escaladas para qualquer tamanho sem perder definição nas bordas",
        "Capturam texturas reais com mais detalhes que qualquer câmera",
        "Dispensa qualquer cálculo matemático na exibição"
      ],
      certa: 0
    },
    {
      q: "O que ocorre na etapa de amostragem durante a digitalização de áudio?",
      opcoes: [
        "A onda sonora contínua é medida em intervalos regulares de tempo",
        "Os quadros de vídeo são agrupados em cenas",
        "A frequência das notas musicais é apagada"
      ],
      certa: 0
    },
    {
      q: "Qual é o papel da resolução em bits no áudio digitalizado?",
      opcoes: [
        "Determinar a precisão na medição da amplitude de cada amostra",
        "Definir o número de linhas de um desenho geométrico",
        "Controlar a velocidade da barra de rolagem"
      ],
      certa: 0
    },
    {
      q: "Como o padrão MIDI representa a música em comparação ao som digitalizado?",
      opcoes: [
        "Registra eventos e comandos musicais (nota, intensidade, tempo e instrumento)",
        "Grava diretamente a onda sonora bruta sem qualquer evento simbólico",
        "Armazena uma sequência de quadros fotográficos"
      ],
      certa: 0
    },
    {
      q: "Por que os arquivos MIDI costumam ter tamanho bem menor que gravações de áudio digitalizado?",
      opcoes: [
        "Porque guardam instruções em vez de longas amostras de onda sonora",
        "Porque eliminam o ritmo e a duração das notas",
        "Porque só reproduzem uma única nota por música"
      ],
      certa: 0
    },
    {
      q: "O que significa a sigla FPS no contexto de vídeo e animação?",
      opcoes: [
        "Quadros por segundo exibidos em sequência",
        "Frequência de pulso sonoro em decibéis",
        "Formato padrão de saturação de cor"
      ],
      certa: 0
    },
    {
      q: "Qual é a função de um codec no vídeo digital?",
      opcoes: [
        "Comprimir e descomprimir os dados de vídeo e áudio para facilitar o armazenamento e a reprodução",
        "Converter arquivos de som em desenhos vetoriais",
        "Substituir a trilha sonora por texto"
      ],
      certa: 0
    },
    {
      q: "Em sistemas multimídia, qual é o papel principal da animação?",
      opcoes: [
        "Representar mudanças ao longo do tempo, guiar a atenção e facilitar a compreensão de processos",
        "Impedir que o usuário veja informações estáticas",
        "Substituir completamente o áudio e o vídeo"
      ],
      certa: 0
    },
    {
      q: "O que são quadros-chave (keyframes) em uma animação?",
      opcoes: [
        "Marcos ou estados principais que servem de referência para gerar o movimento intermediário",
        "Apenas o último quadro preto de um vídeo",
        "Configurações de volume do alto-falante"
      ],
      certa: 0
    },
    {
      q: "O que é interpolação no processo de animação?",
      opcoes: [
        "O cálculo das posições, formas ou transições intermediárias entre estados definidos",
        "A exclusão de quadros para deixar o movimento travado",
        "A troca do idioma de uma narração"
      ],
      certa: 0
    },
    {
      q: "Qual característica diferencia uma fotografia digital de um desenho vetorial?",
      opcoes: [
        "A fotografia é formada por pixels com gradações de cor; o desenho vetorial é formado por objetos geométricos",
        "A fotografia não tem resolução; o desenho vetorial sempre tem serrilhado",
        "A fotografia é um arquivo musical; o desenho vetorial é um vídeo"
      ],
      certa: 0
    },
    {
      q: "Por que a sincronia entre som e imagem é importante em vídeo e animação?",
      opcoes: [
        "Porque mantém a coerência temporal entre o que se ouve e o que acontece na cena",
        "Porque reduz a quantidade de cores da tela",
        "Porque transforma áudio gravado em MIDI automaticamente"
      ],
      certa: 0
    },
    {
      q: "O que acontece quando uma nota MIDI é reproduzida em diferentes sintetizadores?",
      opcoes: [
        "As mesmas instruções musicais podem soar com timbres ou instrumentos diferentes",
        "O arquivo perde todas as informações de duração",
        "A imagem da tela muda de resolução"
      ],
      certa: 0
    }
  ];

  function sortearPerguntas(lista, quantidade) {
    const copia = [...lista];
    for (let i = copia.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copia[i], copia[j]] = [copia[j], copia[i]];
    }
    return copia.slice(0, quantidade);
  }

  function renderizar() {
    area.innerHTML = "";
    const selecionadas = sortearPerguntas(bancoPerguntas, 5);
    const escolhas = new Array(selecionadas.length).fill(null);

    const form = document.createElement("form");

    selecionadas.forEach((item, idx) => {
      const caixa = document.createElement("div");
      caixa.className = "bloco-texto";
      caixa.style.marginBottom = "1rem";

      const enunciado = document.createElement("p");
      enunciado.innerHTML = `<strong>${idx + 1}. ${item.q}</strong>`;
      enunciado.style.marginBottom = "0.75rem";
      caixa.appendChild(enunciado);

      const listaOpcoes = document.createElement("div");
      listaOpcoes.style.display = "flex";
      listaOpcoes.style.flexDirection = "column";
      listaOpcoes.style.gap = "0.55rem";

      const nomeGrupo = `pergunta-${idx}`;

      item.opcoes.forEach((textoOpcao, i) => {
        const linha = document.createElement("label");
        linha.style.display = "flex";
        linha.style.alignItems = "center";
        linha.style.gap = "0.6rem";
        linha.style.cursor = "pointer";
        linha.style.padding = "0.45rem 0.65rem";
        linha.style.borderRadius = "8px";
        linha.style.background = "rgba(255, 255, 255, 0.55)";

        const radio = document.createElement("input");
        radio.type = "radio";
        radio.name = nomeGrupo;
        radio.value = String(i);
        radio.addEventListener("change", () => {
          escolhas[idx] = i;
        });

        const span = document.createElement("span");
        span.textContent = textoOpcao;

        linha.appendChild(radio);
        linha.appendChild(span);
        listaOpcoes.appendChild(linha);
      });

      caixa.appendChild(listaOpcoes);
      form.appendChild(caixa);
    });

    const acoes = document.createElement("div");
    acoes.className = "bloco-texto";
    acoes.style.marginBottom = "1.2rem";

    const btnEnviar = document.createElement("button");
    btnEnviar.type = "submit";
    btnEnviar.className = "btn-acao";
    btnEnviar.textContent = "Enviar respostas";

    const aviso = document.createElement("p");
    aviso.style.marginTop = "0.65rem";
    aviso.style.fontWeight = "600";

    acoes.appendChild(btnEnviar);
    acoes.appendChild(aviso);
    form.appendChild(acoes);

    const resultado = document.createElement("div");
    resultado.className = "bloco-texto";
    resultado.style.display = "none";

    form.addEventListener("submit", (e) => {
      e.preventDefault();

      const faltando = escolhas.findIndex((v) => v === null);
      if (faltando !== -1) {
        aviso.textContent = `Responda à pergunta ${faltando + 1} antes de enviar.`;
        return;
      }

      aviso.textContent = "";
      let acertos = 0;

      const detalhes = selecionadas.map((item, idx) => {
        const marcada = escolhas[idx];
        const acertou = marcada === item.certa;
        if (acertou) acertos++;

        return `
          <div style="margin-top: 0.75rem; padding-top: 0.65rem; border-top: 1px solid rgba(15, 23, 42, 0.2);">
            <p><strong>${idx + 1}. ${item.q}</strong></p>
            <p>Sua resposta: ${item.opcoes[marcada]} — <strong>${acertou ? "Correta" : "Incorreta"}</strong></p>
            ${!acertou ? `<p>Resposta certa: ${item.opcoes[item.certa]}</p>` : ""}
          </div>
        `;
      }).join("");

      resultado.style.display = "block";
      resultado.innerHTML = `
        <p><strong>Resultado final: ${acertos} de ${selecionadas.length} acertos.</strong></p>
        ${detalhes}
        <button type="button" id="btnNovoQuizz" class="btn-acao" style="margin-top: 0.9rem;">Sortear novas 5 perguntas</button>
      `;

      const btnNovo = resultado.querySelector("#btnNovoQuizz");
      if (btnNovo) {
        btnNovo.addEventListener("click", renderizar);
      }
    });

    area.appendChild(form);
    area.appendChild(resultado);
  }

  renderizar();
}