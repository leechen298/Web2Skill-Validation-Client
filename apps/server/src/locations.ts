import type { ServiceCity, ServiceProvince } from "../../../packages/contracts/src/index.js";

const serviceCities: Record<ServiceProvince, readonly { label: string; value: string }[]> = {
  shanghai: [
    { label: "浦东新区", value: "shanghai-pudong" },
    { label: "闵行区", value: "shanghai-minhang" },
    { label: "嘉定区", value: "shanghai-jiading" }
  ],
  jiangsu: [
    { label: "南京市", value: "jiangsu-nanjing" },
    { label: "苏州市", value: "jiangsu-suzhou" },
    { label: "无锡市", value: "jiangsu-wuxi" }
  ],
  guangdong: [
    { label: "广州市", value: "guangdong-guangzhou" },
    { label: "深圳市", value: "guangdong-shenzhen" },
    { label: "佛山市", value: "guangdong-foshan" }
  ],
  zhejiang: [
    { label: "杭州市", value: "zhejiang-hangzhou" },
    { label: "宁波市", value: "zhejiang-ningbo" },
    { label: "嘉兴市", value: "zhejiang-jiaxing" }
  ]
};

export function getServiceCities(province: ServiceProvince) {
  return serviceCities[province].map((option) => ({ ...option }));
}

export function findServiceCityLabel(cityCode: ServiceCity): string {
  for (const options of Object.values(serviceCities)) {
    const city = options.find((option) => option.value === cityCode);
    if (city) return city.label;
  }
  throw new Error("unknown service city");
}
