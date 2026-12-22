// 只匯出天空背景用到的 three.js 類別；npm run build:vendor 會打包成 vendor/three.min.js
export {
  WebGLRenderer, Scene, OrthographicCamera, Group, Color, SRGBColorSpace, DataTexture,
  Mesh, MeshBasicMaterial, CircleGeometry, PlaneGeometry,
  Points, PointsMaterial, LineSegments, LineBasicMaterial, BufferGeometry, BufferAttribute
} from 'three';
