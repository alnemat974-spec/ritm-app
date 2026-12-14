const monthNames = [
  "январь", "февраль", "март", "апрель", "май", "июнь",
  "июль", "август", "сентябрь", "октябрь", "ноябрь", "декабрь",
];
const monthNamesGenitive = [
  "января", "февраля", "марта", "апреля", "мая", "июня",
  "июля", "августа", "сентября", "октября", "ноября", "декабря",
];
const weekdays = ["понедельник", "вторник", "среда", "четверг", "пятница", "суббота", "воскресенье"];
const weekdayShort = ["ПН", "ВТ", "СР", "ЧТ", "ПТ", "СБ", "ВС"];
const storageKey = "ritm-calendar-plans-v1";
const now = new Date();
const todayKey = formatDateKey(now);
let visibleYear = now.getFullYear();
let selectedDate = todayKey;
let plans = readPlans();
const supabaseConfig = window.RITM_SUPABASE_CONFIG || {};
const backendConfigured = Boolean(
  window.supabase?.createClient
  && supabaseConfig.url?.startsWith("https://")
  && !supabaseConfig.url.includes("YOUR_PROJECT_ID")
  && supabaseConfig.publishableKey
  && !supabaseConfig.publishableKey.includes("YOUR_SUPABASE_"),
);
const backend = backendConfigured
  ? window.supabase.createClient(supabaseConfig.url, supabaseConfig.publishableKey)
  : null;
let authUser = null;
let currentProfile = null;
let friendLinks = [];
let searchResults = [];
let selectedFriend = null;
let selectedSharedView = "calendar";
let accountMode = "signin";
const calendarSyncTimers = new Map();

const monthsGrid = document.querySelector("#months-grid");
const dialog = document.querySelector("#day-dialog");
const scheduleList = document.querySelector("#schedule-list");

function formatDateKey(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function readPlans() {
  try {
    return JSON.parse(localStorage.getItem(storageKey) || "{}");
  } catch {
    return {};
  }
}

function createDefaultTasks() {
  return Array.from({ length: 18 }, (_, index) => ({
    hour: index + 7,
    minute: 0,
    text: "",
    done: false,
  }));
}

function getTasks(dateKey) {
  return plans[dateKey] || createDefaultTasks();
}

function savePlans() {
  localStorage.setItem(storageKey, JSON.stringify(plans));
  if (authUser) syncCalendarDay(selectedDate, plans[selectedDate]);
  renderMonths();
  renderSummary();
  renderProgress();
}

function renderMonths() {
  document.querySelector("#year-label").textContent = visibleYear;
  document.querySelector("#footer-year").textContent = visibleYear;
  monthsGrid.replaceChildren();

  monthNames.forEach((name, monthIndex) => {
    const card = document.createElement("article");
    card.className = "month-card";
    const firstWeekday = (new Date(visibleYear, monthIndex, 1).getDay() + 6) % 7;
    const daysInMonth = new Date(visibleYear, monthIndex + 1, 0).getDate();
    const monthPlanCount = Object.keys(plans).filter((key) => {
      const [year, month] = key.split("-").map(Number);
      return year === visibleYear && month === monthIndex + 1;
    }).length;

    const header = document.createElement("div");
    header.className = "month-card-header";
    const title = document.createElement("span");
    title.className = "month-name";
    title.textContent = name;
    const count = document.createElement("span");
    count.className = "month-count";
    count.textContent = monthPlanCount ? `${monthPlanCount} дн. с планом` : "";
    header.append(title, count);

    const days = document.createElement("div");
    days.className = "month-days";
    days.setAttribute("role", "group");
    days.setAttribute("aria-label", `${name} ${visibleYear}`);

    weekdayShort.forEach((label) => {
      const weekday = document.createElement("span");
      weekday.className = "weekday-label";
      weekday.textContent = label;
      weekday.setAttribute("aria-hidden", "true");
      days.append(weekday);
    });

    for (let blank = 0; blank < firstWeekday; blank += 1) {
      const empty = document.createElement("span");
      empty.className = "day-empty";
      empty.setAttribute("aria-hidden", "true");
      days.append(empty);
    }

    for (let day = 1; day <= daysInMonth; day += 1) {
      const dateKey = `${visibleYear}-${String(monthIndex + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      const weekday = (firstWeekday + day - 1) % 7;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "day-button";
      button.textContent = day;
      button.setAttribute("aria-label", `${day} ${monthNamesGenitive[monthIndex]} ${visibleYear}`);
      if (dateKey === todayKey) button.classList.add("is-today");
      if (dateKey === selectedDate) button.classList.add("is-selected");
      if (weekday >= 5) button.classList.add("is-weekend");
      if (plans[dateKey]) button.classList.add("has-plan");
      button.addEventListener("click", () => openDay(dateKey, button.getBoundingClientRect()));
      days.append(button);
    }

    card.append(header, days);
    monthsGrid.append(card);
  });
  renderTodayWidget();
}

function renderSummary() {
  let plannedDays = 0;
  let completedTasks = 0;
  for (const [dateKey, tasks] of Object.entries(plans)) {
    if (Number(dateKey.slice(0, 4)) !== visibleYear) continue;
    if (tasks.some((task) => task.text.trim())) plannedDays += 1;
    completedTasks += tasks.filter((task) => task.done).length;
  }
  document.querySelector("#planned-count").textContent = plannedDays;
  document.querySelector("#done-count").textContent = completedTasks;
}

function openDay(dateKey, sourceRect = null) {
  selectedDate = dateKey;
  const [year, month, day] = dateKey.split("-").map(Number);
  const date = new Date(year, month - 1, day);
  document.querySelector("#dialog-title").textContent = `${day} ${monthNamesGenitive[month - 1]}`;
  document.querySelector("#dialog-subtitle").textContent = `${weekdays[(date.getDay() + 6) % 7]} · ${year}`;
  renderMonths();
  renderTasks();
  dialog.showModal();
  if (sourceRect) animateDateFlight(sourceRect, day);
}

async function animateDateFlight(sourceRect, day) {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

  const entrance = dialog.querySelector(".dialog-content").getAnimations().find((animation) => animation.playState === "running");
  if (entrance) await entrance.finished.catch(() => {});
  if (!dialog.open) return;

  const title = document.querySelector("#dialog-title");
  const titleRect = title.getBoundingClientRect();
  const flightSize = 24;
  const sourceX = sourceRect.left + sourceRect.width / 2 - flightSize / 2;
  const sourceY = sourceRect.top + sourceRect.height / 2 - flightSize / 2;
  const targetX = titleRect.left + Math.min(titleRect.width / 2, 24) - flightSize / 2;
  const targetY = titleRect.top + titleRect.height / 2 - flightSize / 2;
  const deltaX = targetX - sourceX;
  const deltaY = targetY - sourceY;
  const flight = document.createElement("span");
  flight.className = "date-flight";
  flight.textContent = day;
  flight.setAttribute("aria-hidden", "true");
  flight.style.left = `${sourceX}px`;
  flight.style.top = `${sourceY}px`;
  dialog.append(flight);

  const travel = (progress) => `translate(${deltaX * progress}px, ${deltaY * progress}px)`;
  const animation = flight.animate([
    { transform: `${travel(0)} scale(1) rotate(0deg)`, opacity: 1, offset: 0 },
    { transform: `${travel(.62)} scale(1.2) rotate(7deg)`, opacity: 1, offset: .56, easing: "cubic-bezier(.18,.72,.28,1)" },
    { transform: `${travel(.92)} scale(.9, 1.12) rotate(-6deg)`, opacity: 1, offset: .76 },
    { transform: `${travel(1)} scale(1.12, .84) rotate(4deg)`, opacity: 1, offset: .86 },
    { transform: `${travel(1)} scale(.94, 1.08) rotate(-2deg)`, opacity: 1, offset: .93 },
    { transform: `${travel(1)} scale(1.02, .98) rotate(1deg)`, opacity: .9, offset: .97 },
    { transform: `${travel(1)} scale(.72) rotate(0deg)`, opacity: 0, offset: 1 },
  ], { duration: 760, easing: "cubic-bezier(.2,.7,.25,1)", fill: "forwards" });
  animation.finished.then(() => flight.remove(), () => flight.remove());
}

function renderTasks() {
  const tasks = getTasks(selectedDate).slice().sort((first, second) => first.hour * 60 + first.minute - (second.hour * 60 + second.minute));
  scheduleList.replaceChildren();

  tasks.forEach((task, index) => {
    const row = document.createElement("div");
    row.className = `task-row${task.done ? " is-done" : ""}`;

    const time = document.createElement("div");
    time.className = "task-time";
    const hour = document.createElement("select");
    hour.setAttribute("aria-label", `Час дела ${index + 1}`);
    for (let value = 7; value <= 24; value += 1) {
      const option = new Option(String(value).padStart(2, "0"), value);
      hour.add(option);
    }
    hour.value = task.hour;
    const colon = document.createElement("span");
    colon.className = "time-colon";
    colon.textContent = ":";
    const minute = document.createElement("select");
    minute.setAttribute("aria-label", `Минуты дела ${index + 1}`);
    for (let value = 0; value < 60; value += 1) {
      minute.add(new Option(String(value).padStart(2, "0"), value));
    }
    minute.value = task.minute;
    minute.disabled = task.hour === 24;
    time.append(hour, colon, minute);

    const input = document.createElement("input");
    input.className = "task-input";
    input.type = "text";
    input.maxLength = 180;
    input.value = task.text;
    input.placeholder = "Что нужно сделать?";
    input.setAttribute("aria-label", `Дело на ${String(task.hour).padStart(2, "0")}:${String(task.minute).padStart(2, "0")}`);

    const checkWrap = document.createElement("label");
    checkWrap.className = "task-check-wrap";
    checkWrap.setAttribute("aria-label", "Отметить выполненным");
    const checkbox = document.createElement("input");
    checkbox.className = "task-check";
    checkbox.type = "checkbox";
    checkbox.checked = task.done;
    checkWrap.append(checkbox);

    function updateTask(field, value) {
      task[field] = value;
      if (field === "hour" && value === 24) task.minute = 0;
      plans[selectedDate] = tasks;
      savePlans();
      if (field === "hour" || field === "minute") renderTasks();
      else if (field === "done") {
        row.classList.toggle("is-done", value);
      }
    }

    hour.addEventListener("change", () => updateTask("hour", Number(hour.value)));
    minute.addEventListener("change", () => updateTask("minute", Number(minute.value)));
    input.addEventListener("input", () => updateTask("text", input.value));
    checkbox.addEventListener("change", () => updateTask("done", checkbox.checked));
    row.append(time, input, checkWrap);
    scheduleList.append(row);
  });

  renderProgress();
}

function renderProgress() {
  if (!dialog.open) return;
  const tasks = getTasks(selectedDate);
  const complete = tasks.filter((task) => task.done).length;
  const total = tasks.length;
  document.querySelector("#progress-label").textContent = `${complete} из ${total} выполнено`;
  document.querySelector("#progress-fill").style.width = `${total ? (complete / total) * 100 : 0}%`;
}

document.querySelector("#prev-year").addEventListener("click", () => {
  visibleYear -= 1;
  renderMonths();
  renderSummary();
});
document.querySelector("#next-year").addEventListener("click", () => {
  visibleYear += 1;
  renderMonths();
  renderSummary();
});
document.querySelector("#today-button").addEventListener("click", () => {
  activateView("calendar");
  visibleYear = now.getFullYear();
  openDay(todayKey);
});
document.querySelector("#close-dialog").addEventListener("click", () => dialog.close());
document.querySelector("#add-task").addEventListener("click", () => {
  const tasks = getTasks(selectedDate);
  const lastHour = tasks.reduce((latest, task) => Math.max(latest, task.hour), 6);
  const hour = Math.min(lastHour + 1, 24);
  tasks.push({ hour, minute: 0, text: "", done: false });
  plans[selectedDate] = tasks;
  savePlans();
  renderTasks();
  scheduleList.lastElementChild?.scrollIntoView({ block: "nearest", behavior: "smooth" });
});
dialog.addEventListener("click", (event) => {
  if (event.target === dialog) dialog.close();
});

renderMonths();
renderSummary();

const studyStorageKey = "ritm-study-practice-v1";
const subjectInfo = {
  math: {
    title: "Математика",
    kicker: "МЫСЛИ ПО ШАГАМ",
    description: "Разбирай тему по шагам и тренируйся на задачах.",
    intro: "Напиши тему, которую хочешь разобрать. Я подготовлю короткую тренировку.",
    placeholder: "Например: линейные уравнения",
    suggestions: ["Дроби", "Проценты", "Геометрия"],
  },
  english: {
    title: "Английский",
    kicker: "ПРАКТИКА КАЖДЫЙ ДЕНЬ",
    description: "Расширяй словарный запас и увереннее строй фразы.",
    intro: "Выбери тему для английского. Я соберу практику слов, предложений и письма.",
    placeholder: "Например: путешествия и аэропорт",
    suggestions: ["Путешествия", "Еда и кафе", "Present Simple"],
  },
};
let activeSubject = "math";
let studyPlans = readStudyPlans();

function readStudyPlans() {
  try {
    return JSON.parse(localStorage.getItem(studyStorageKey) || "{}");
  } catch {
    return {};
  }
}

function activateView(viewName) {
  if (viewName === "math" || viewName === "english") activeSubject = viewName;

  const showView = () => {
    const calendarActive = viewName === "calendar";
    const friendsActive = viewName === "friends";
    document.querySelector("#calendar-view").hidden = !calendarActive;
    document.querySelector("#study-view").hidden = calendarActive || friendsActive;
    document.querySelector("#friends-view").hidden = !friendsActive;
    document.querySelector("#calendar-view").classList.toggle("is-active", calendarActive);
    document.querySelector("#study-view").classList.toggle("is-active", !calendarActive && !friendsActive);
    document.querySelector("#friends-view").classList.toggle("is-active", friendsActive);

    document.querySelectorAll(".nav-button").forEach((button) => {
      const active = button.dataset.view === viewName;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", String(active));
    });

    if (friendsActive) renderFriendsView();
    else if (!calendarActive) renderStudyView();
  };

  if (document.startViewTransition && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    const transition = document.startViewTransition(showView);
    transition.ready.catch(() => {});
    transition.finished.catch(() => {});
  } else {
    showView();
  }
}

function renderStudyView() {
  const info = subjectInfo[activeSubject];
  const saved = studyPlans[activeSubject] || {};
  document.querySelector("#subject-kicker").textContent = info.kicker;
  document.querySelector("#study-title").textContent = info.title;
  document.querySelector("#subject-description").textContent = info.description;
  document.querySelector("#agent-intro").textContent = info.intro;
  document.querySelector("#topic-input").placeholder = info.placeholder;
  document.querySelector("#topic-input").value = saved.topic || "";
  document.querySelector("#level-select").value = saved.level || "steady";
  document.querySelector("#agent-message").textContent = saved.assignments?.length ? "Тренировка готова. Отмечай задания по мере выполнения." : "";

  const suggestions = document.querySelector("#topic-suggestions");
  suggestions.replaceChildren();
  info.suggestions.forEach((topic) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "topic-chip";
    button.textContent = topic;
    button.addEventListener("click", () => {
      document.querySelector("#topic-input").value = topic;
      document.querySelector("#topic-input").focus();
    });
    suggestions.append(button);
  });

  renderAssignments();
}

function randomInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function greatestCommonDivisor(first, second) {
  return second ? greatestCommonDivisor(second, first % second) : Math.abs(first);
}

function buildLesson(subject, topic, level) {
  if (subject === "english") {
    const grammar = level === "starter" ? "Present Simple" : level === "stretch" ? "два времени на выбор" : "Present Simple и Past Simple";
    return {
      explanation: `Сначала выпиши слова и выражения по теме «${topic}». Затем собери предложение в порядке subject + verb + details. Для привычек обычно подходит Present Simple; для событий в прошлом используй Past Simple.`,
      workedExample: "I usually travel by train. — Я обычно езжу на поезде.\nLast year, I visited London. — В прошлом году я посетил Лондон.",
      assignments: [
        { kind: "СЛОВА", title: "Собери словарь", text: `Запиши 6 английских слов по теме «${topic}» и рядом укажи перевод.`, answerMode: "words", minWords: 6, hint: "Разделяй слова запятыми или переноси каждое на новую строку." },
        { kind: "ПРЕДЛОЖЕНИЯ", title: "Скажи своими словами", text: `Составь 3 предложения на английском о теме «${topic}». Используй ${grammar}.`, answerMode: "sentences", minSentences: 3, hint: "Начни каждое предложение с подлежащего, затем поставь глагол и добавь детали." },
        { kind: "ПИСЬМО", title: "Короткая заметка", text: `Напиши 4–6 предложений на английском по теме «${topic}». Используй минимум 3 новых слова из своего списка.`, answerMode: "sentences", minSentences: 4, hint: "Проверь заглавные буквы, порядок слов и точку в конце каждого предложения." },
      ],
    };
  }

  const upper = level === "starter" ? 12 : level === "stretch" ? 60 : 30;
  if (/дроб|fraction/i.test(topic)) {
    const denominator = randomInt(5, level === "stretch" ? 12 : 9);
    const first = randomInt(1, denominator - 1);
    const second = randomInt(1, denominator - first);
    const sum = first + second;
    const divisor = greatestCommonDivisor(sum, denominator);
    return {
      explanation: "У дробей с одинаковым знаменателем складывай только числители. Знаменатель показывает размер частей, поэтому он остаётся тем же. В конце сократи дробь, если числитель и знаменатель делятся на одно число.",
      workedExample: "2/8 + 3/8 = 5/8\nЗнаменатель одинаковый, значит складываем 2 + 3, а 8 оставляем.",
      assignments: [
        { kind: "ВЫЧИСЛЕНИЕ", title: "Сложи и сократи", text: `Вычисли и сократи результат: ${first}/${denominator} + ${second}/${denominator}.`, answerMode: "fraction", answer: `${sum / divisor}/${denominator / divisor}`, hint: "Сложи числители. Затем проверь, можно ли разделить обе части дроби на одно число." },
        { kind: "СРАВНЕНИЕ", title: "Найди знак", text: `Сравни ${first}/${denominator} и ${second}/${denominator}. Запиши знак <, > или = и объясни почему.`, answerMode: "symbol", answer: first > second ? ">" : first < second ? "<" : "=", hint: "При одинаковых знаменателях больше та дробь, у которой больше числитель." },
        { kind: "СВОЯ ЗАДАЧА", title: "Придумай пример", text: `Составь свою задачу по теме «${topic}», реши её и проверь ответ обратным действием.`, answerMode: "reflection", minWords: 8, hint: "Используй дроби с одинаковыми знаменателями и покажи вычисление." },
      ],
    };
  }
  if (/процент|percent/i.test(topic)) {
    const percent = randomInt(1, level === "stretch" ? 8 : 5) * 10;
    const amount = randomInt(2, 20) * 10;
    const part = amount * percent / 100;
    return {
      explanation: "Процент — это сотая доля целого: 1% = 1/100. Чтобы найти p% от числа, раздели число на 100 и умножь на p. Чтобы найти целое по его проценту, раздели известную часть на p/100.",
      workedExample: "20% от 50 = 50 ÷ 100 × 20 = 10\nЕсли 10 — это 20%, то целое: 10 ÷ 0,2 = 50.",
      assignments: [
        { kind: "ВЫЧИСЛЕНИЕ", title: "Найди часть числа", text: `Сколько будет ${percent}% от ${amount}? Покажи вычисления.`, answerMode: "number", answer: String(part), hint: `Сначала найди 1% от ${amount}, разделив число на 100. Затем умножь результат на ${percent}.` },
        { kind: "ОБРАТНАЯ ЗАДАЧА", title: "Восстанови целое", text: `${percent}% числа равны ${part}. Найди исходное число.`, answerMode: "number", answer: String(amount), hint: `Переведи ${percent}% в десятичную дробь и раздели на неё известную часть.` },
        { kind: "СВОЯ ЗАДАЧА", title: "Найди проценты вокруг", text: `Придумай жизненную задачу по теме «${topic}» и реши её с пояснением.`, answerMode: "reflection", minWords: 8, hint: "Подойдут скидка, чаевые или часть выполненной работы. Запиши исходное число и процент." },
      ],
    };
  }
  if (/уравнен|equation|алгебр/i.test(topic)) {
    const solution = randomInt(2, level === "stretch" ? 25 : 12);
    const coefficient = randomInt(2, level === "starter" ? 4 : 9);
    const offset = randomInt(1, upper);
    return {
      explanation: "Цель уравнения — оставить неизвестное x в одной части. Делай обратные действия в обратном порядке: сначала перенеси число, выполнив обратную операцию, потом раздели на коэффициент перед x. Одно и то же действие выполняй с обеими частями.",
      workedExample: "3x + 4 = 19\nВычитаем 4: 3x = 15\nДелим на 3: x = 5\nПроверка: 3 × 5 + 4 = 19.",
      assignments: [
        { kind: "РЕШЕНИЕ", title: "Реши уравнение", text: `Найди x: ${coefficient}x + ${offset} = ${coefficient * solution + offset}.`, answerMode: "number", answer: String(solution), hint: `Сначала вычти ${offset} из обеих частей, затем раздели обе части на ${coefficient}.` },
        { kind: "ПРОВЕРКА", title: "Проверь подстановкой", text: `Подставь найденное значение x обратно в уравнение и проверь обе части.`, answerMode: "reflection", minWords: 6, hint: "Подставь свой x в левую часть и вычисли её. Она должна совпасть с правой." },
        { kind: "СВОЯ ЗАДАЧА", title: "Составь похожее", text: `Придумай уравнение по теме «${topic}», у которого x = ${solution + 1}, и реши его.`, answerMode: "reflection", minWords: 8, hint: `Начни с x = ${solution + 1}, умножь его на коэффициент и добавь число.` },
      ],
    };
  }
  if (/геометр|треуголь|периметр|площад|geometry/i.test(topic)) {
    const width = randomInt(3, upper);
    const height = randomInt(2, Math.max(3, Math.floor(upper / 2)));
    return {
      explanation: "Периметр — длина границы фигуры. У прямоугольника P = 2 × (длина + ширина). Площадь показывает, сколько квадратных единиц помещается внутри: S = длина × ширина. Для площади указывай квадратные единицы.",
      workedExample: "Стороны 5 см и 3 см\nP = 2 × (5 + 3) = 16 см\nS = 5 × 3 = 15 см².",
      assignments: [
        { kind: "ПЕРИМЕТР", title: "Найди периметр", text: `Прямоугольник имеет стороны ${width} см и ${height} см. Найди периметр и запиши формулу.`, answerMode: "number", answer: String(2 * (width + height)), hint: "Сложи длину и ширину, затем умножь сумму на 2." },
        { kind: "ПЛОЩАДЬ", title: "Найди площадь", text: `Найди площадь прямоугольника со сторонами ${width} см и ${height} см. Укажи единицы ответа.`, answerMode: "number", answer: String(width * height), hint: "Умножь длину на ширину. Для ответа используй квадратные сантиметры." },
        { kind: "СВОЯ ЗАДАЧА", title: "Нарисуй и объясни", text: `Придумай чертёж по теме «${topic}» и составь к нему одну задачу с решением.`, answerMode: "reflection", minWords: 8, hint: "Нарисуй прямоугольник, подпиши обе стороны и выбери: найти периметр или площадь." },
      ],
    };
  }

  const first = randomInt(2, upper);
  const second = randomInt(2, upper);
  const third = randomInt(2, Math.min(12, upper));
  return {
    explanation: `Начни тему «${topic}» с главного правила. Разбери условие, выпиши известные данные и выбери действие, которое связывает их с вопросом. В вычислениях сначала выполняй умножение и деление, потом сложение и вычитание.`,
    workedExample: "4 + 3 × 2\nСначала умножаем: 3 × 2 = 6\nЗатем складываем: 4 + 6 = 10.",
    assignments: [
      { kind: "РАЗМИНКА", title: "Посчитай внимательно", text: `Вычисли ${first} + ${second} × ${third}. Запиши порядок действий.`, answerMode: "number", answer: String(first + second * third), hint: "Сначала выполни умножение, затем прибавь первое число." },
      { kind: "ПРАВИЛО", title: "Объясни идею", text: `Запиши своими словами главное правило по теме «${topic}» и придумай короткий пример.`, answerMode: "reflection", minWords: 8, hint: "Сформулируй правило одним предложением и добавь пример с вычислением." },
      { kind: "СВОЯ ЗАДАЧА", title: "Закрепи тему", text: `Составь и реши одну задачу по теме «${topic}». В конце проверь ответ другим способом.`, answerMode: "reflection", minWords: 10, hint: "Задача должна содержать условие, вопрос, решение и проверку." },
    ],
  };
}

function saveStudyPlans(subject = activeSubject) {
  localStorage.setItem(studyStorageKey, JSON.stringify(studyPlans));
  if (authUser && studyPlans[subject]) syncStudyPlan(subject, studyPlans[subject]);
}

function renderAssignments() {
  const plan = studyPlans[activeSubject];
  const assignments = plan?.assignments || [];
  const hasAssignments = assignments.length > 0;
  const assignmentList = document.querySelector("#assignment-list");
  const lesson = document.querySelector("#lesson-explanation");
  assignmentList.replaceChildren();
  lesson.hidden = !plan?.explanation;
  document.querySelector("#assignment-empty").hidden = hasAssignments;
  document.querySelector("#assignment-progress").hidden = !hasAssignments;

  if (plan?.explanation) {
    document.querySelector("#lesson-title").textContent = `Разбор: ${plan.topic}`;
    document.querySelector("#lesson-copy").textContent = plan.explanation;
    document.querySelector("#worked-example").textContent = plan.workedExample || "";
  }

  if (!hasAssignments) {
    document.querySelector("#assignment-description").textContent = "Выбери тему слева, и Нова подготовит задания.";
    return;
  }

  document.querySelector("#assignment-description").textContent = `Тема: ${plan.topic} · ${plan.levelLabel}`;
  const completed = assignments.filter((assignment) => assignment.done).length;
  document.querySelector("#completed-tasks").textContent = completed;
  document.querySelector("#total-tasks").textContent = assignments.length;

  assignments.forEach((assignment, index) => {
    const card = document.createElement("article");
    card.className = `task-card${assignment.done ? " is-complete" : ""}`;
    const top = document.createElement("div");
    top.className = "task-card-top";
    const number = document.createElement("span");
    number.className = "task-number";
    number.textContent = `ЗАДАНИЕ 0${index + 1}`;
    const kind = document.createElement("span");
    kind.className = "task-kind";
    kind.textContent = assignment.kind;
    top.append(number, kind);

    const title = document.createElement("h3");
    title.textContent = assignment.title;
    const copy = document.createElement("p");
    copy.className = "task-card-copy";
    copy.textContent = assignment.text;

    const answerLabel = document.createElement("label");
    answerLabel.className = "task-answer-label";
    answerLabel.textContent = activeSubject === "english" ? "ТВОЙ ОТВЕТ НА АНГЛИЙСКОМ" : "РЕШИ И ВВЕДИ ОТВЕТ";
    const answerInput = document.createElement("textarea");
    answerInput.className = "task-answer";
    answerInput.rows = 2;
    answerInput.maxLength = 500;
    answerInput.value = assignment.response || "";
    answerInput.placeholder = assignment.answerMode === "reflection" || assignment.answerMode === "sentences" || assignment.answerMode === "words"
      ? "Напиши решение или свой вариант..."
      : "Введи число или дробь...";
    answerInput.setAttribute("aria-label", `Ответ: ${assignment.title}`);

    const taskTools = document.createElement("div");
    taskTools.className = "task-tools";
    const hintButton = document.createElement("button");
    hintButton.type = "button";
    hintButton.className = "task-tool-button";
    hintButton.textContent = assignment.hintVisible ? "Скрыть подсказку" : "Подсказка";
    const hint = document.createElement("p");
    hint.className = "task-hint";
    hint.hidden = !assignment.hintVisible;
    hint.textContent = assignment.hint || "Вернись к объяснению и повтори решённый пример по шагам.";
    hintButton.addEventListener("click", () => {
      assignment.hintVisible = !assignment.hintVisible;
      hint.hidden = !assignment.hintVisible;
      hintButton.textContent = assignment.hintVisible ? "Скрыть подсказку" : "Подсказка";
    });
    taskTools.append(hintButton);

    if (assignment.answer !== undefined) {
      const answerButton = document.createElement("button");
      answerButton.type = "button";
      answerButton.className = "task-tool-button answer-key-button";
      answerButton.textContent = assignment.answerVisible ? "Скрыть ответ" : "Показать ответ";
      const answerKey = document.createElement("span");
      answerKey.className = "task-answer-key";
      answerKey.hidden = !assignment.answerVisible;
      answerKey.textContent = assignment.answer;
      answerButton.addEventListener("click", () => {
        assignment.answerVisible = !assignment.answerVisible;
        answerKey.hidden = !assignment.answerVisible;
        answerButton.textContent = assignment.answerVisible ? "Скрыть ответ" : "Показать ответ";
      });
      taskTools.append(answerButton, answerKey);
    }

    const feedback = document.createElement("p");
    feedback.className = `task-feedback${assignment.answerFeedback ? assignment.answerFeedback.correct ? " is-correct" : " is-try-again" : ""}`;
    feedback.hidden = !assignment.answerFeedback;
    feedback.textContent = assignment.answerFeedback?.message || "";
    const checkAnswer = document.createElement("button");
    checkAnswer.type = "button";
    checkAnswer.className = "check-answer-button";
    checkAnswer.textContent = "Проверить ответ";
    checkAnswer.addEventListener("click", () => {
      assignment.response = answerInput.value.trim();
      assignment.answerFeedback = checkAnswerForTask(assignment, assignment.response);
      if (assignment.answerFeedback.correct) assignment.done = true;
      saveStudyPlans();
      renderAssignments();
    });

    const completeButton = document.createElement("button");
    completeButton.type = "button";
    completeButton.className = "task-complete";
    completeButton.setAttribute("aria-pressed", String(assignment.done));
    const check = document.createElement("span");
    check.textContent = assignment.done ? "✓" : "";
    completeButton.append(check, document.createTextNode(assignment.done ? "Выполнено" : "Отметить выполненным"));
    completeButton.addEventListener("click", () => {
      assignment.done = !assignment.done;
      saveStudyPlans();
      renderAssignments();
    });
    card.append(top, title, copy, answerLabel, answerInput, taskTools, hint, feedback, checkAnswer, completeButton);
    assignmentList.append(card);
  });
}

function checkAnswerForTask(assignment, response) {
  if (!response) return { correct: false, message: "Напиши ответ, чтобы проверить его." };
  const mode = assignment.answerMode;
  let correct = false;
  let message = "Пока не сходится. Попробуй ещё раз или открой подсказку.";

  if (mode === "number") {
    const numberMatch = response.replace(",", ".").match(/-?\d+(?:\.\d+)?/);
    const value = numberMatch ? Number(numberMatch[0]) : Number.NaN;
    correct = Number.isFinite(value) && Math.abs(value - Number(assignment.answer)) < 0.0001;
  } else if (mode === "fraction") {
    const match = response.match(/^(-?\d+)\s*\/\s*(\d+)$/);
    if (match && Number(match[2]) !== 0) {
      const value = Number(match[1]) / Number(match[2]);
      const expected = assignment.answer.split("/").map(Number);
      correct = Math.abs(value - expected[0] / expected[1]) < 0.0001;
    }
  } else if (mode === "symbol") {
    correct = response.trim() === assignment.answer;
  } else if (mode === "words") {
    const words = response.split(/[\s,;]+/).filter(Boolean);
    correct = words.length >= (assignment.minWords || 6);
    message = correct
      ? "Список готов. Сверь перевод и написание каждого слова."
      : `Добавь ещё слова: сейчас ${words.length}, нужно не меньше ${assignment.minWords || 6}.`;
  } else if (mode === "sentences") {
    const sentenceCount = (response.match(/[.!?]+/g) || []).length;
    correct = sentenceCount >= (assignment.minSentences || 3);
    message = correct
      ? "Структура выполнена. Теперь проверь времена и порядок слов."
      : `Добавь законченные предложения с точкой: сейчас ${sentenceCount}, нужно не меньше ${assignment.minSentences || 3}.`;
  } else {
    const wordCount = response.split(/\s+/).filter(Boolean).length;
    correct = wordCount >= (assignment.minWords || 8);
    message = correct
      ? "Хорошая попытка. Сверь решение с правилом и проверь каждый шаг."
      : `Раскрой ход решения чуть подробнее: сейчас ${wordCount} слов.`;
  }

  if (correct && (mode === "number" || mode === "fraction" || mode === "symbol")) {
    message = "Верно. Отлично разобрался!";
  }
  return { correct, message };
}

document.querySelector("#topic-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const topic = document.querySelector("#topic-input").value.trim();
  if (!topic) return;

  const subject = activeSubject;
  const level = document.querySelector("#level-select").value;
  const levelLabels = { starter: "начальный уровень", steady: "средний уровень", stretch: "продвинутый уровень" };
  const lesson = buildLesson(subject, topic, level);
  const generateButton = document.querySelector("#generate-button");
  const agentMessage = document.querySelector("#agent-message");
  generateButton.disabled = true;
  generateButton.classList.add("is-loading");
  generateButton.textContent = "Составляю тренировку...";
  agentMessage.textContent = `Подбираю задания по теме «${topic}»`;
  await new Promise((resolve) => setTimeout(resolve, 420));

  studyPlans[subject] = {
    topic,
    level,
    levelLabel: levelLabels[level],
    explanation: lesson.explanation,
    workedExample: lesson.workedExample,
    assignments: lesson.assignments.map((assignment) => ({ ...assignment, done: false })),
  };
  saveStudyPlans();
  if (activeSubject === subject) {
    renderAssignments();
    agentMessage.textContent = "Тренировка готова. Отмечай задания по мере выполнения.";
  }
  generateButton.disabled = false;
  generateButton.classList.remove("is-loading");
  generateButton.innerHTML = "<span aria-hidden=\"true\">✦</span> Разобрать тему <span class=\"button-arrow\" aria-hidden=\"true\">→</span>";
});

renderStudyView();

const accountDialog = document.querySelector("#account-dialog");
const accountForm = document.querySelector("#account-form");

function setFriendMessage(message) {
  document.querySelector("#friends-message").textContent = message;
}

function updateAccountButton() {
  const button = document.querySelector("#account-button");
  button.textContent = currentProfile?.username ? `@${currentProfile.username}` : "Войти";
  button.setAttribute("aria-label", authUser ? `Аккаунт @${currentProfile?.username || "пользователь"}` : "Войти или создать аккаунт");
}

function setAccountMode(mode) {
  accountMode = mode;
  const signingUp = mode === "signup";
  document.querySelector("#account-title").textContent = signingUp ? "Создать аккаунт" : "Войти";
  document.querySelector("#account-description").textContent = signingUp
    ? "Придумай никнейм, по которому тебя найдут друзья."
    : "Войди, чтобы находить друзей и делиться планами.";
  document.querySelector("#account-username-row").hidden = !signingUp;
  document.querySelector("#account-username").required = signingUp;
  document.querySelector("#account-submit").textContent = signingUp ? "Зарегистрироваться" : "Войти";
  document.querySelector("#account-switch-copy").innerHTML = signingUp
    ? 'Уже есть аккаунт? <button id="account-mode-toggle" type="button">Войти</button>'
    : 'Впервые здесь? <button id="account-mode-toggle" type="button">Создать аккаунт</button>';
  document.querySelector("#account-mode-toggle").addEventListener("click", () => setAccountMode(signingUp ? "signin" : "signup"));
  document.querySelector("#account-status").textContent = "";
}

function renderAccountDialog() {
  const fields = document.querySelectorAll("#account-email, #account-password");
  const usernameRow = document.querySelector("#account-username-row");
  const signedIn = Boolean(authUser);
  fields.forEach((field) => {
    field.closest("label").hidden = signedIn;
    field.required = !signedIn;
  });
  usernameRow.hidden = signedIn || accountMode !== "signup";
  document.querySelector("#account-username").required = !signedIn && accountMode === "signup";
  document.querySelector("#account-submit").hidden = signedIn;
  document.querySelector("#account-switch-copy").hidden = signedIn;
  document.querySelector("#account-logout").hidden = !signedIn;
  if (signedIn) {
    document.querySelector("#account-title").textContent = `@${currentProfile?.username || "профиль"}`;
    document.querySelector("#account-description").textContent = "Твой профиль виден по нику. Данные закрыты, пока ты не включишь доступ.";
  }
}

function showAccountDialog() {
  if (!authUser) setAccountMode("signin");
  renderAccountDialog();
  if (!backend) {
    document.querySelector("#account-status").textContent = "Подключи Supabase в supabase-config.js и выполни supabase.sql, чтобы включить аккаунты.";
  }
  accountDialog.showModal();
}

async function handleAuthUser(user) {
  authUser = user;
  currentProfile = null;
  selectedFriend = null;
  friendLinks = [];

  if (!user || !backend) {
    searchResults = [];
    closeFriendProfile();
    updateAccountButton();
    renderFriendsView();
    return;
  }

  const [{ data: profile, error: profileError }, { data: sharing, error: sharingError }] = await Promise.all([
    backend.from("profiles").select("user_id, username, display_name").eq("user_id", user.id).maybeSingle(),
    backend.from("sharing_settings").select("share_calendar, share_math, share_english").eq("user_id", user.id).maybeSingle(),
  ]);
  if (profileError) {
    document.querySelector("#account-status").textContent = profileError.message;
    return;
  }

  currentProfile = profile;
  updateAccountButton();
  if (sharingError) setFriendMessage(sharingError.message);
  applySharingSettings(sharing || {});
  renderAccountDialog();
  await hydrateRemoteData(user.id);
  await loadFriendLinks();
}

function applySharingSettings(settings) {
  document.querySelector("#share-calendar").checked = Boolean(settings.share_calendar);
  document.querySelector("#share-math").checked = Boolean(settings.share_math);
  document.querySelector("#share-english").checked = Boolean(settings.share_english);
}

async function hydrateRemoteData(userId) {
  if (!backend) return;
  const [{ data: remoteDays }, { data: remoteStudies }] = await Promise.all([
    backend.from("calendar_days").select("day, tasks").eq("user_id", userId).gte("day", `${visibleYear}-01-01`).lte("day", `${visibleYear}-12-31`),
    backend.from("study_plans").select("subject, topic, level, level_label, explanation, worked_example, assignments").eq("user_id", userId),
  ]);

  (remoteDays || []).forEach((row) => {
    if (!plans[row.day]) plans[row.day] = row.tasks;
  });
  (remoteStudies || []).forEach((row) => {
    if (!studyPlans[row.subject]) {
      studyPlans[row.subject] = {
        topic: row.topic,
        level: row.level,
        levelLabel: row.level_label,
        explanation: row.explanation,
        workedExample: row.worked_example,
        assignments: row.assignments,
      };
    }
  });
  localStorage.setItem(storageKey, JSON.stringify(plans));
  localStorage.setItem(studyStorageKey, JSON.stringify(studyPlans));
  renderMonths();
  renderSummary();
  if (!document.querySelector("#study-view").hidden) renderStudyView();
}

function syncCalendarDay(day, tasks) {
  if (!backend || !authUser || !tasks) return;
  const userId = authUser.id;
  clearTimeout(calendarSyncTimers.get(day));
  const timer = setTimeout(async () => {
    const { error } = await backend.from("calendar_days").upsert(
      { user_id: userId, day, tasks },
      { onConflict: "user_id,day" },
    );
    if (error && authUser?.id === userId) setFriendMessage(`Не удалось сохранить день онлайн: ${error.message}`);
    calendarSyncTimers.delete(day);
  }, 450);
  calendarSyncTimers.set(day, timer);
}

async function syncStudyPlan(subject, plan) {
  if (!backend || !authUser) return;
  const { error } = await backend.from("study_plans").upsert({
    user_id: authUser.id,
    subject,
    topic: plan.topic,
    level: plan.level,
    level_label: plan.levelLabel,
    explanation: plan.explanation || "",
    worked_example: plan.workedExample || "",
    assignments: plan.assignments,
  }, { onConflict: "user_id,subject" });
  if (error) setFriendMessage(`Не удалось сохранить занятия онлайн: ${error.message}`);
}

async function syncLocalDataToAccount() {
  if (!backend || !authUser) return;
  const status = document.querySelector("#sharing-status");
  status.textContent = "Синхронизирую данные...";
  const userId = authUser.id;
  const dayRows = Object.entries(plans).map(([day, tasks]) => ({ user_id: userId, day, tasks }));
  const studyRows = Object.entries(studyPlans).filter(([, plan]) => plan?.assignments?.length).map(([subject, plan]) => ({
    user_id: userId,
    subject,
    topic: plan.topic,
    level: plan.level || "steady",
    level_label: plan.levelLabel || "средний уровень",
    explanation: plan.explanation || "",
    worked_example: plan.workedExample || "",
    assignments: plan.assignments,
  }));

  const results = await Promise.all([
    dayRows.length ? backend.from("calendar_days").upsert(dayRows, { onConflict: "user_id,day" }) : Promise.resolve({ error: null }),
    studyRows.length ? backend.from("study_plans").upsert(studyRows, { onConflict: "user_id,subject" }) : Promise.resolve({ error: null }),
  ]);
  const error = results.find((result) => result.error)?.error;
  status.textContent = error ? `Не удалось синхронизировать: ${error.message}` : "Локальные планы загружены в аккаунт.";
}

function renderFriendsView() {
  const signedIn = Boolean(backend && authUser);
  document.querySelector("#sharing-form").hidden = !signedIn;
  const signInButton = document.querySelector("#friend-signin");
  signInButton.hidden = signedIn;

  if (!backend) {
    document.querySelector("#friend-empty h2").textContent = "Подключи онлайн-профиль";
    document.querySelector("#friend-empty p").textContent = "Добавь настройки Supabase, чтобы искать людей по нику и делиться планами.";
    setFriendMessage("Для общего поиска нужен Supabase-проект. Инструкция будет в SUPABASE_SETUP.md.");
    renderFriendLists();
    return;
  }
  if (!authUser) {
    document.querySelector("#friend-empty h2").textContent = "Войди, чтобы найти друзей";
    document.querySelector("#friend-empty p").textContent = "После входа можно искать по нику, отправлять заявки и выбирать, чем делиться.";
    setFriendMessage("");
    renderFriendLists();
    return;
  }

  document.querySelector("#friend-empty h2").textContent = "Выбери друга";
  document.querySelector("#friend-empty p").textContent = "Найди человека по нику или выбери кого-нибудь из списка.";
  setFriendMessage("");
  renderFriendLists();
  loadFriendLinks();
}

function makeFriendRow(person, description, actions = []) {
  const row = document.createElement("div");
  row.className = "friend-row";
  const avatar = document.createElement("span");
  avatar.className = "friend-avatar";
  avatar.textContent = (person.display_name || person.username || "?").slice(0, 1);
  const main = document.createElement("div");
  main.className = "friend-row-main";
  const username = document.createElement("strong");
  username.textContent = `@${person.username}`;
  const subline = document.createElement("small");
  subline.textContent = description;
  main.append(username, subline);
  row.append(avatar, main);
  if (actions.length) {
    const actionWrap = document.createElement("div");
    actionWrap.className = "friend-row-actions";
    actions.forEach((action) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = `friend-row-action${action.primary ? " is-primary" : ""}`;
      button.textContent = action.label;
      button.disabled = Boolean(action.disabled);
      button.addEventListener("click", action.onClick);
      actionWrap.append(button);
    });
    row.append(actionWrap);
  }
  return row;
}

function renderFriendLists() {
  const resultsContainer = document.querySelector("#friend-search-results");
  const requestsContainer = document.querySelector("#friend-requests");
  const friendsContainer = document.querySelector("#friend-list");
  resultsContainer.replaceChildren();
  requestsContainer.replaceChildren();
  friendsContainer.replaceChildren();

  if (!backend || !authUser) {
    resultsContainer.append(emptyFriendNote(backend ? "Войди, чтобы искать пользователей." : "Поиск включится после подключения Supabase."));
    requestsContainer.append(emptyFriendNote("Пока нет заявок."));
    friendsContainer.append(emptyFriendNote("Список друзей пуст."));
    return;
  }

  searchResults.forEach((person) => {
    const link = friendLinks.find((item) => item.friend_id === person.user_id);
    let action;
    if (link?.status === "accepted") {
      action = { label: "Открыть", primary: true, onClick: () => openFriend(link) };
    } else if (link?.status === "pending" && link.direction === "outgoing") {
      action = { label: "Отправлена", disabled: true, onClick: () => {} };
    } else if (link?.status === "pending") {
      action = { label: "Принять", primary: true, onClick: () => respondToRequest(link.request_id, true) };
    } else {
      action = { label: "Добавить", primary: true, onClick: () => sendFriendRequest(person.user_id) };
    }
    resultsContainer.append(makeFriendRow(person, person.display_name || "Пользователь Ритм", [action]));
  });
  if (!searchResults.length) resultsContainer.append(emptyFriendNote("Введи ник или его часть, чтобы начать поиск."));
  document.querySelector("#search-result-count").textContent = searchResults.length || "";

  const incoming = friendLinks.filter((link) => link.status === "pending" && link.direction === "incoming");
  const outgoing = friendLinks.filter((link) => link.status === "pending" && link.direction === "outgoing");
  document.querySelector("#pending-count").textContent = incoming.length || "";
  incoming.forEach((link) => requestsContainer.append(makeFriendRow(link, "Хочет добавить тебя", [
    { label: "Принять", primary: true, onClick: () => respondToRequest(link.request_id, true) },
    { label: "Нет", onClick: () => respondToRequest(link.request_id, false) },
  ])));
  outgoing.forEach((link) => requestsContainer.append(makeFriendRow(link, "Ожидает ответа", [{ label: "Ожидание", disabled: true, onClick: () => {} }])));
  if (!incoming.length && !outgoing.length) requestsContainer.append(emptyFriendNote("Пока нет заявок."));

  const friends = friendLinks.filter((link) => link.status === "accepted");
  document.querySelector("#friend-count").textContent = friends.length || "";
  friends.forEach((friend) => friendsContainer.append(makeFriendRow(friend, "Друг", [{ label: "Смотреть", primary: true, onClick: () => openFriend(friend) }])));
  if (!friends.length) friendsContainer.append(emptyFriendNote("Принятые заявки появятся здесь."));
}

function emptyFriendNote(message) {
  const note = document.createElement("p");
  note.className = "friend-empty-note";
  note.textContent = message;
  return note;
}

async function loadFriendLinks() {
  if (!backend || !authUser) return;
  const { data, error } = await backend.rpc("get_friend_links");
  if (error) {
    setFriendMessage(`Не удалось загрузить список: ${error.message}`);
    return;
  }
  friendLinks = data || [];
  renderFriendLists();
  if (selectedFriend) {
    const updated = friendLinks.find((link) => link.friend_id === selectedFriend.friend_id && link.status === "accepted");
    if (!updated) closeFriendProfile();
    else selectedFriend = updated;
  }
}

async function sendFriendRequest(friendId) {
  const { error } = await backend.from("friend_requests").insert({
    sender_id: authUser.id,
    recipient_id: friendId,
    status: "pending",
  });
  if (error) setFriendMessage(error.code === "23505" ? "Заявка этому человеку уже отправлена." : error.message);
  else setFriendMessage("Заявка отправлена.");
  await loadFriendLinks();
  renderFriendLists();
}

async function respondToRequest(requestId, accept) {
  const { data, error } = await backend.rpc("respond_friend_request", { p_request_id: requestId, p_accept: accept });
  if (error) setFriendMessage(error.message);
  else if (data) setFriendMessage(accept ? "Заявка принята. Теперь можно делиться планами." : "Заявка отклонена.");
  await loadFriendLinks();
  renderFriendLists();
}

function openFriend(friend) {
  selectedFriend = friend;
  selectedSharedView = "calendar";
  document.querySelector("#friend-empty").hidden = true;
  document.querySelector("#friend-profile").hidden = false;
  document.querySelector("#friend-content-title").textContent = `@${friend.username}`;
  document.querySelector("#friend-avatar").textContent = (friend.display_name || friend.username).slice(0, 1);
  document.querySelectorAll(".shared-tab").forEach((tab) => tab.classList.toggle("is-active", tab.dataset.sharedView === selectedSharedView));
  loadSharedContent();
}

function closeFriendProfile() {
  selectedFriend = null;
  document.querySelector("#friend-profile").hidden = true;
  document.querySelector("#friend-empty").hidden = false;
}

async function loadSharedContent() {
  const host = document.querySelector("#shared-content");
  host.replaceChildren();
  if (!backend || !selectedFriend) return;

  const section = selectedSharedView;
  const permissionColumn = { calendar: "share_calendar", math: "share_math", english: "share_english" }[section];
  const { data: settings, error: settingsError } = await backend.from("sharing_settings")
    .select("share_calendar, share_math, share_english")
    .eq("user_id", selectedFriend.friend_id)
    .maybeSingle();
  if (settingsError) {
    renderSharedEmpty("Не удалось проверить разрешение", settingsError.message);
    return;
  }
  if (!settings?.[permissionColumn]) {
    renderSharedEmpty("Этот раздел закрыт", "Друг пока не разрешил смотреть этот раздел.");
    return;
  }

  if (section === "calendar") await renderSharedCalendar(host, selectedFriend.friend_id);
  else await renderSharedStudyPlan(host, selectedFriend.friend_id, section);
}

function renderSharedEmpty(title, description) {
  const empty = document.createElement("div");
  empty.className = "shared-empty";
  const heading = document.createElement("strong");
  heading.textContent = title;
  const text = document.createElement("span");
  text.textContent = description;
  empty.append(heading, text);
  document.querySelector("#shared-content").append(empty);
}

async function renderSharedCalendar(host, friendId) {
  const { data, error } = await backend.from("calendar_days")
    .select("day, tasks")
    .eq("user_id", friendId)
    .gte("day", `${visibleYear}-01-01`)
    .lte("day", `${visibleYear}-12-31`)
    .order("day", { ascending: true })
    .limit(100);
  if (error) {
    renderSharedEmpty("Не удалось открыть календарь", error.message);
    return;
  }
  const days = (data || []).filter((row) => row.tasks?.some((task) => task.text?.trim()));
  if (!days.length) {
    renderSharedEmpty("Пока нет общих планов", `У друга ещё нет сохранённых дел за ${visibleYear}.`);
    return;
  }

  days.forEach((item) => {
    const date = new Date(`${item.day}T00:00:00`);
    const row = document.createElement("article");
    row.className = "shared-day";
    const dateBox = document.createElement("div");
    dateBox.className = "shared-day-date";
    const dateTitle = document.createElement("strong");
    dateTitle.textContent = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long" }).format(date);
    const dateSubtitle = document.createElement("span");
    dateSubtitle.textContent = weekdays[(date.getDay() + 6) % 7];
    dateBox.append(dateTitle, dateSubtitle);
    const taskList = document.createElement("div");
    taskList.className = "shared-day-tasks";
    item.tasks.filter((task) => task.text?.trim()).slice(0, 3).forEach((task) => {
      const taskText = document.createElement("span");
      taskText.textContent = `${String(task.hour).padStart(2, "0")}:${String(task.minute).padStart(2, "0")} · ${task.text}`;
      taskList.append(taskText);
    });
    const copy = document.createElement("button");
    copy.type = "button";
    copy.className = "copy-shared-button";
    copy.textContent = "Добавить себе";
    copy.addEventListener("click", () => copyFriendDay(item, copy));
    row.append(dateBox, taskList, copy);
    host.append(row);
  });
}

function copyFriendDay(item, button) {
  const copiedTasks = item.tasks.filter((task) => task.text?.trim()).map((task) => ({
    hour: Number(task.hour),
    minute: Number(task.minute),
    text: task.text,
    done: false,
  }));
  plans[item.day] = [...(plans[item.day] || createDefaultTasks()), ...copiedTasks];
  localStorage.setItem(storageKey, JSON.stringify(plans));
  if (authUser) syncCalendarDay(item.day, plans[item.day]);
  renderMonths();
  renderSummary();
  button.textContent = "Добавлено";
  button.disabled = true;
}

async function renderSharedStudyPlan(host, friendId, subject) {
  const { data, error } = await backend.from("study_plans")
    .select("topic, level_label, explanation, worked_example, assignments")
    .eq("user_id", friendId)
    .eq("subject", subject)
    .maybeSingle();
  if (error) {
    renderSharedEmpty("Не удалось открыть тренировку", error.message);
    return;
  }
  if (!data) {
    renderSharedEmpty("Тренировки пока нет", "Когда друг сохранит занятие по этой теме, оно появится здесь.");
    return;
  }
  const card = document.createElement("article");
  card.className = "shared-plan";
  const title = document.createElement("h3");
  title.textContent = data.topic;
  const level = document.createElement("p");
  level.textContent = data.level_label;
  const explanation = document.createElement("p");
  explanation.className = "shared-lesson-copy";
  explanation.textContent = data.explanation || "Разбор темы пока не сохранён.";
  const example = document.createElement("p");
  example.className = "shared-lesson-example";
  example.textContent = data.worked_example || "";
  const tasks = document.createElement("div");
  tasks.className = "shared-plan-tasks";
  (data.assignments || []).forEach((assignment, index) => {
    const task = document.createElement("div");
    task.className = "shared-plan-task";
    task.textContent = `${String(index + 1).padStart(2, "0")} · ${assignment.title}: ${assignment.text}`;
    tasks.append(task);
  });
  const copy = document.createElement("button");
  copy.type = "button";
  copy.className = "copy-shared-button";
  copy.textContent = "Добавить тренировку себе";
  copy.addEventListener("click", () => copyFriendStudyPlan(subject, data, copy));
  card.append(title, level, explanation, example, tasks, copy);
  host.append(card);
}

function copyFriendStudyPlan(subject, data, button) {
  studyPlans[subject] = {
    topic: data.topic,
    level: "steady",
    levelLabel: data.level_label,
    explanation: data.explanation,
    workedExample: data.worked_example,
    assignments: (data.assignments || []).map((assignment) => ({ ...assignment, done: false })),
  };
  saveStudyPlans(subject);
  button.textContent = "Добавлено";
  button.disabled = true;
}

async function saveSharingSettings() {
  if (!backend || !authUser) return;
  const status = document.querySelector("#sharing-status");
  const { error } = await backend.from("sharing_settings").upsert({
    user_id: authUser.id,
    share_calendar: document.querySelector("#share-calendar").checked,
    share_math: document.querySelector("#share-math").checked,
    share_english: document.querySelector("#share-english").checked,
  }, { onConflict: "user_id" });
  status.textContent = error ? `Не удалось сохранить: ${error.message}` : "Настройки доступа сохранены.";
}

document.querySelectorAll(".nav-button").forEach((button) => {
  button.addEventListener("click", () => activateView(button.dataset.view));
});

document.querySelector("#account-button").addEventListener("click", showAccountDialog);
document.querySelector("#close-account").addEventListener("click", () => accountDialog.close());
document.querySelector("#friend-signin").addEventListener("click", showAccountDialog);
document.querySelector("#account-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const status = document.querySelector("#account-status");
  if (!backend) {
    status.textContent = "Сначала настрой Supabase в supabase-config.js.";
    return;
  }

  const email = document.querySelector("#account-email").value.trim();
  const password = document.querySelector("#account-password").value;
  const submit = document.querySelector("#account-submit");
  submit.disabled = true;
  status.textContent = "Подключаю аккаунт...";
  let result;

  if (accountMode === "signup") {
    const username = document.querySelector("#account-username").value.trim().toLowerCase();
    if (!/^[a-z0-9_.-]{3,24}$/.test(username)) {
      status.textContent = "Ник: 3–24 символа, английские буквы, цифры, точка, дефис или _.";
      submit.disabled = false;
      return;
    }
    result = await backend.auth.signUp({ email, password, options: { data: { username } } });
    if (!result.error && !result.data.session) {
      status.textContent = "Проверь почту и подтверди адрес, затем войди в аккаунт.";
      submit.disabled = false;
      return;
    }
  } else {
    result = await backend.auth.signInWithPassword({ email, password });
  }

  submit.disabled = false;
  if (result.error) {
    status.textContent = result.error.message;
    return;
  }
  await handleAuthUser(result.data.user);
  accountDialog.close();
  if (document.querySelector("#friends-view").classList.contains("is-active")) activateView("friends");
});

document.querySelector("#account-logout").addEventListener("click", async () => {
  const { error } = await backend.auth.signOut({ scope: "local" });
  if (error) document.querySelector("#account-status").textContent = error.message;
  else {
    await handleAuthUser(null);
    accountDialog.close();
  }
});

document.querySelector("#friend-search-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!backend || !authUser) {
    showAccountDialog();
    return;
  }
  const query = document.querySelector("#friend-search").value.trim();
  if (query.length < 2) return;
  setFriendMessage("Ищу пользователей...");
  const { data, error } = await backend.rpc("search_profiles", { p_query: query, p_limit: 12 });
  searchResults = data || [];
  setFriendMessage(error ? `Поиск не удался: ${error.message}` : searchResults.length ? "" : "По этому нику никого не найдено.");
  renderFriendLists();
});

document.querySelectorAll(".share-option input").forEach((input) => input.addEventListener("change", saveSharingSettings));
document.querySelector("#sync-account-data").addEventListener("click", syncLocalDataToAccount);
document.querySelectorAll(".shared-tab").forEach((tab) => {
  tab.addEventListener("click", () => {
    selectedSharedView = tab.dataset.sharedView;
    document.querySelectorAll(".shared-tab").forEach((item) => item.classList.toggle("is-active", item === tab));
    loadSharedContent();
  });
});
document.querySelector("#remove-friend").addEventListener("click", async () => {
  if (!selectedFriend || !backend) return;
  const { error } = await backend.rpc("remove_friend", { p_friend_id: selectedFriend.friend_id });
  if (error) setFriendMessage(error.message);
  else setFriendMessage("Друг удалён из списка. Доступ к твоим данным закрыт.");
  closeFriendProfile();
  await loadFriendLinks();
});

async function initializeBackend() {
  updateAccountButton();
  renderFriendsView();
  if (!backend) return;
  const { data, error } = await backend.auth.getSession();
  if (error) {
    setFriendMessage(error.message);
    return;
  }
  await handleAuthUser(data.session?.user || null);
  backend.auth.onAuthStateChange((_event, session) => {
    setTimeout(() => handleAuthUser(session?.user || null), 0);
  });
}

void initializeBackend();

let deferredInstallPrompt = null;
const installButton = document.querySelector("#install-app-button");
const installStatus = document.querySelector("#install-status");
const isStandalone = () => window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const isAppleMobile = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

if (isStandalone()) {
  installStatus.textContent = "Приложение уже на экране телефона.";
} else if (!isAppleMobile) {
  installButton.hidden = true;
}

window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  deferredInstallPrompt = event;
  installButton.hidden = false;
});

window.addEventListener("appinstalled", () => {
  deferredInstallPrompt = null;
  installStatus.textContent = "Ритм установлен.";
});

installButton.addEventListener("click", async () => {
  if (deferredInstallPrompt) {
    deferredInstallPrompt.prompt();
    const choice = await deferredInstallPrompt.userChoice;
    installStatus.textContent = choice.outcome === "accepted" ? "Добавлено на экран телефона." : "Установку можно выполнить позже.";
    deferredInstallPrompt = null;
  } else if (isAppleMobile) {
    installStatus.textContent = "В Safari нажми «Поделиться», затем «На экран Домой».";
  } else {
    installStatus.textContent = "Открой меню браузера и выбери «Установить приложение».";
  }
});

if ("serviceWorker" in navigator && location.protocol !== "file:") {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {
      installStatus.textContent = "Офлайн-режим недоступен в этом браузере.";
    });
  });
}

const swipeViews = ["calendar", "math", "english", "friends"];
let swipeStart = null;
document.querySelectorAll(".view").forEach((view) => {
  view.addEventListener("pointerdown", (event) => {
    if (event.pointerType === "mouse" || event.target.closest("button, input, textarea, select, a")) return;
    swipeStart = { x: event.clientX, y: event.clientY, pointerId: event.pointerId };
  }, { passive: true });
  view.addEventListener("pointerup", (event) => {
    if (!swipeStart || event.pointerId !== swipeStart.pointerId) return;
    const deltaX = event.clientX - swipeStart.x;
    const deltaY = event.clientY - swipeStart.y;
    swipeStart = null;
    if (Math.abs(deltaX) < 80 || Math.abs(deltaX) < Math.abs(deltaY) * 1.3) return;
    const active = document.querySelector(".nav-button[aria-pressed='true']")?.dataset.view;
    const index = swipeViews.indexOf(active);
    const next = swipeViews[index + (deltaX < 0 ? 1 : -1)];
    if (next) activateView(next);
  }, { passive: true });
  view.addEventListener("pointercancel", () => { swipeStart = null; }, { passive: true });
});

function renderTodayWidget() {
  const dateLabel = document.querySelector("#today-widget-date");
  const list = document.querySelector("#today-widget-list");
  const empty = document.querySelector("#today-widget-empty");
  if (!dateLabel || !list || !empty) return;

  dateLabel.textContent = new Intl.DateTimeFormat("ru-RU", { weekday: "long", day: "numeric", month: "long" }).format(now);
  const tasks = (plans[todayKey] || [])
    .filter((task) => task.text?.trim())
    .slice()
    .sort((first, second) => first.hour * 60 + first.minute - (second.hour * 60 + second.minute));
  list.replaceChildren();
  tasks.slice(0, 3).forEach((task) => {
    const item = document.createElement("div");
    item.className = `widget-task${task.done ? " is-done" : ""}`;
    const time = document.createElement("time");
    time.textContent = `${String(task.hour).padStart(2, "0")}:${String(task.minute).padStart(2, "0")}`;
    const label = document.createElement("span");
    label.textContent = task.text;
    item.append(time, label);
    list.append(item);
  });
  empty.hidden = tasks.length > 0;
  if (tasks.length > 3) {
    const more = document.createElement("span");
    more.className = "widget-more";
    more.textContent = `+ ещё ${tasks.length - 3}`;
    list.append(more);
  }
}

document.querySelector("#open-widget-day").addEventListener("click", () => {
  visibleYear = now.getFullYear();
  activateView("calendar");
  openDay(todayKey);
});