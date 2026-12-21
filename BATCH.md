# Axios Batch

An independent [Axios](https://github.com/axios/axios/tree/ff6f62894640782779f6aeefdc752f02acbed3b4) fork by [mirikk007](https://github.com/mirikk007). [MIT license](LICENSE). The new method lives in this repository. The upstream npm package has its own API.

Use `batch` to fetch a list without starting every request at once. If one endpoint fails, the other responses stay available. See the [original discussion](https://github.com/axios/axios/issues/384).

## Try it locally

With Node.js 24 and npm, run the following commands from a terminal.

```sh
git clone https://github.com/mirikk007/axios-batch.git
cd axios-batch
npm ci --ignore-scripts
npm run build
npm run test:vitest:unit -- tests/unit/core/batch.test.js
```

Open [batch-demo.html](batch-demo.html) in your browser after the build. The demo uses a local adapter with simulated delays and one failure. No API keys or network requests are needed.

To use this build in another project, run `npm pack --ignore-scripts` in the checkout, then install the resulting local tarball in that project with npm. The package retains the upstream name `axios`.

## Fetch two resources at a time

```js
import axios from 'axios';

const api = axios.create({ baseURL: 'https://example.com/api', timeout: 5000 });
const controller = new AbortController();
const items = ['/profile', '/activity', { url: '/reports', params: { page: 2 } }];

const pending = api.batch(items, { concurrency: 2, signal: controller.signal });
// Call controller.abort() from your cancel button while the batch is pending.
const results = await pending;

for (const [index, result] of results.entries()) {
  if (result.status === 'fulfilled') {
    console.log(index, result.value.data);
  } else if (axios.isCancel(result.reason)) {
    console.log(index, 'Canceled');
  } else {
    console.warn(index, result.reason.message);
  }
}
```

Replace the example base URL and paths with your endpoints. Both `axios.batch` and `axios.create().batch` use the regular request pipeline, including interceptors and `validateStatus`.

| Option | Behavior |
| --- | --- |
| `concurrency` | Positive safe integer, default **4**. Counts pending request promises per batch. Streams may still be open after a promise resolves. |
| `signal` | Optional AbortSignal. Aborting stops new dispatches and signals active requests. A custom adapter must honor cancellation. |

Results follow input order. A failed request occupies its own result slot. Completed results survive cancellation. Queued items become rejected results with a `CanceledError`. Per-request cancellation only affects that item. An empty array resolves to `[]`.

An invalid list, invalid item shape, bad concurrency or malformed batch signal rejects the batch with `ERR_BAD_OPTION_VALUE` before dispatch. Individual Axios config errors are recorded per item. The queue copies list entries by reference. Treat configs as immutable until completion.

## По-русски

В этой версии Axios метод `batch()` выполняет запросы с ограничением параллелизма. По умолчанию одновременно работают до четырёх запросов. Порядок результатов совпадает с исходным списком. Если один запрос завершится ошибкой, успешные ответы останутся доступны.

После сборки откройте [демо](batch-demo.html), выберите лимит и запустите очередь. Нажмите «Отменить», чтобы проверить, какие ответы сохранились. Все запросы в демо имитируются локально.
