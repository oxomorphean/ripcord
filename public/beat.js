// Browsers slow the timers of a page in the background, but not those of a worker. A page that waits
// for a price has to keep its pace while its owner looks at another tab.
let timer;
onmessage = ({ data }) => {
  clearInterval(timer);
  timer = setInterval(() => postMessage(0), data);
};
