/** 共享 fetch stub 响应体工厂（HY-WEB 项⑦：12 个测试文件的原地重复定义收拢到唯一来源）。 */
export function jsonResponse(data: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => data,
    text: async () => JSON.stringify(data),
  };
}
